import { createHash } from "node:crypto";
import type { PluggySyncSummary } from "@finance/contracts";
import type { createPluggyRepository } from "@finance/db";
import {
  DomainError, isSettledPluggyMovement, localKindsForPluggy, maskPersonalDocuments, pairReplacedPluggyMovements, suggestPluggyReconciliations,
  type FinanceService, type LocalPluggyTransaction,
} from "@finance/domain";
import { todayCivil } from "@/components/finance-format";
import type { PluggyClient, PluggyCredentials, PluggyTransaction } from "../client";

type Repository = Pick<ReturnType<typeof createPluggyRepository>,
  "startRun" | "finishRun" | "listConnections" | "listAccountLinks" | "claimConnection" | "releaseConnection"
  | "saveAccountSync" | "listAccountObservationsForSync" | "listRefundedTransactionIds" | "countPendingObservations">;
type SavedSettings = { userId: string; reconciliationEnabled: boolean; revision: number; fromOn: string | null };
type Link = Awaited<ReturnType<Repository["listAccountLinks"]>>[number];
type Stored = Awaited<ReturnType<Repository["listAccountObservationsForSync"]>>[number];
type Changes = Array<Parameters<Repository["saveAccountSync"]>[4][number]>;
type Run = NonNullable<Awaited<ReturnType<Repository["finishRun"]>>>;

const dayMs = 86_400_000;
const overlapMs = 3 * dayMs;
/** The date window is read again on every run, because a movement can be moved or replaced days after it first appears. */
const windowDays = 7;
/** Movements still in review are always re-read. Resolved ones only while the bank may still change them. */
const rereadDays = 180;
const maxIds = 500;
/** A card movement withdrawn while its bill closes usually comes back within three days. */
const withdrawalGraceMs = 3 * dayMs;
/** How far back a withdrawn movement may explain one republished with another date. It covers a whole bill cycle. */
const replacementDays = 45;
const maxRunMs = 120_000;

const localKinds = new Set(["income", "expense", "transfer", "refund"]);
const controls = /[\p{Cc}\p{Cf}]/gu;

function safeDescription(value: string): string {
  return maskPersonalDocuments(value.replace(controls, " ")).trim().slice(0, 500) || "Movimento sem descrição";
}

function relativeDay(date: string, delta: number): string {
  return new Date(Date.parse(date + "T00:00:00Z") + delta * dayMs).toISOString().slice(0, 10);
}

function externalKey({ connectionId, externalAccountId }: Pick<Link, "connectionId" | "externalAccountId">) {
  return `${connectionId}/${externalAccountId}`;
}

/** Takes back an open question about a withdrawal. It is asked again if the movement is still missing later. */
function takeBack(row: Stored): Changes[number] | null {
  const asked = createHash("sha256").update(`withdrawn:${row.id}`).digest("hex");
  if (!row.removedAt || row.state === "resolved" || row.fingerprint !== asked) return null;
  const { stored, values } = unchanged(row);
  return { stored, values: { ...values, observedAt: row.removedAt, fingerprint: createHash("sha256").update(`held:${row.id}`).digest("hex") } };
}

/**
 * Hides a withdrawn movement from the queue. One that already has an entry is asked about once, after the usual delay for it to return.
 * `observedAt` tells when. While `held`, a movement Marvin cannot read may be its replacement, so nothing is asked and an open question is taken back.
 */
function withdrawal(row: Stored, now: Date, held: boolean): Changes[number] | null {
  const asked = createHash("sha256").update(`withdrawn:${row.id}`).digest("hex");
  const ask = !held && row.linkedTransactionId !== null && row.fingerprint !== asked
    && row.removedAt !== null && now.getTime() - row.removedAt.getTime() >= withdrawalGraceMs;
  if (row.removedAt && !ask) return held ? takeBack(row) : null;
  const { stored, values } = unchanged(row);
  return { stored, values: { ...values, observedAt: now, removedAt: row.removedAt ?? now, ...(ask && { state: "divergence" as const, fingerprint: asked }) } };
}

function unchanged({ id, version, userId: _user, connectionId: _connection, externalAccountId: _external, accountId: _account, proposalContext: _context, ...values }: Stored): Changes[number] {
  return { stored: { id, version }, values };
}

function sameValues(stored: Stored, values: Changes[number]["values"]) {
  const comparable = (row: Partial<Stored>) => JSON.stringify([
    row.externalTransactionId, row.providerId, row.bookedOn, row.occurredOn, row.occurredAt?.getTime() ?? null, row.amountMinor?.toString(),
    row.description, row.kind, row.status, row.state, row.fingerprint, row.linkedTransactionId, row.removedAt?.getTime() ?? null,
    row.candidates?.map(({ transactionId, occurredOn, amountMinor, description, score, reasons }) => [transactionId, occurredOn, amountMinor, description, score, reasons]),
  ]);
  return comparable(stored) === comparable(values as Partial<Stored>);
}

function localCandidates(history: Awaited<ReturnType<FinanceService["transactionHistory"]>>, accountId: string): LocalPluggyTransaction[] {
  return history.flatMap(transaction => {
    if (!localKinds.has(transaction.kind) || transaction.reversedByTransactionIds.length || transaction.reversalOfTransactionId) return [];
    const entry = transaction.entries.find(entry => entry.accountId === accountId && entry.currency === "BRL");
    if (!entry) return [];
    return [{
      id: transaction.id,
      accountId,
      kind: transaction.kind === "expense" && entry.accountType === "credit_card" ? "credit_purchase" : transaction.kind as LocalPluggyTransaction["kind"],
      occurredOn: transaction.occurredOn,
      description: safeDescription(transaction.description),
      amountMinor: entry.amountMinor.toString(),
      active: true,
      merchant: transaction.counterpartyName,
      paymentMethod: transaction.paymentMethod,
      categoryId: transaction.allocations.length === 1 ? transaction.allocations[0].categoryId : null,
    }];
  });
}

function summary(run: Run): PluggySyncSummary {
  return { status: run.status, lastRunAt: run.finishedAt?.toISOString() ?? null, retrieved: run.retrieved, pending: run.pending };
}

function paused(): PluggySyncSummary {
  return { status: "paused", lastRunAt: null, retrieved: 0, pending: 0 };
}

export async function runPluggySync(dependencies: {
  repository: Repository;
  service: Pick<FinanceService, "transactionHistory" | "transactionsById">;
  client: Pick<PluggyClient, "getItem" | "listAccounts" | "listTransactions">;
  credentials: () => PluggyCredentials;
}, settings: SavedSettings | null, trigger: { requestId: string; scheduled: boolean }, options: {
  now?: () => Date;
  signal?: AbortSignal;
} = {}): Promise<PluggySyncSummary> {
  if (!settings?.reconciliationEnabled || !settings.fromOn) return paused();
  const { repository, service, client } = dependencies;
  const { userId, fromOn, revision } = settings;
  const startedAt = options.now?.() ?? new Date();
  const today = todayCivil(startedAt);
  if (fromOn > today) return paused();
  const signal = options.signal ? AbortSignal.any([options.signal, AbortSignal.timeout(maxRunMs)]) : AbortSignal.timeout(maxRunMs);
  const claim = await repository.startRun(userId, revision, trigger.requestId, trigger.scheduled ? today : null);
  if (claim.status === "paused") return paused();
  if (claim.status === "existing") return summary(claim.run);

  const run = claim.run;
  let completed = 0;
  let failed = false;
  let retrieved = 0;
  let pending = 0;
  try {
    const credentials = dependencies.credentials();
    const [links, connections] = await Promise.all([
      repository.listAccountLinks(userId),
      repository.listConnections(userId),
    ]);

    if (!links.length) failed = true;
    const linkedAccounts = new Set(links.map(externalKey));

    /** `fresh` is false while the item is updating or partly failing: what is missing then says nothing about the bank. */
    async function syncAccount(link: Link, account: Awaited<ReturnType<typeof client.listAccounts>>[number], lease: string, fresh: boolean) {
      const windowFrom = link.checkpointAt ? relativeDay(todayCivil(link.checkpointAt), -windowDays) : fromOn;
      const [stored, refunded, ...reads] = await Promise.all([
        repository.listAccountObservationsForSync(userId, link),
        repository.listRefundedTransactionIds(userId),
        // By date: installments and scheduled payments are created long before the day they count.
        client.listTransactions(credentials, account, { from: windowFrom > fromOn ? windowFrom : fromOn, to: today }, signal),
        // By creation: what the bank reports late, with an older date.
        ...(link.checkpointAt ? [client.listTransactions(credentials, account, { createdAtFrom: new Date(link.checkpointAt.getTime() - overlapMs).toISOString() }, signal)] : []),
      ]);
      const byId = new Map<string, PluggyTransaction>();
      const rejected = new Map<string, Link["unreadable"][number]>();
      const collect = ({ transactions, rejected: unread }: Awaited<ReturnType<typeof client.listTransactions>>) => {
        for (const transaction of transactions) byId.set(transaction.id, transaction);
        for (const row of unread) rejected.set(row.id, { ...row, description: row.description && safeDescription(row.description) });
      };
      reads.forEach(collect);

      const isCurrent = (row: Stored) => externalKey(row) === externalKey(link);
      const rereadFrom = relativeDay(today, -rereadDays);
      const missing = stored.filter(row => isCurrent(row) && !byId.has(row.externalTransactionId) && !rejected.has(row.externalTransactionId)
        && (row.state !== "resolved" || (row.bookedOn ?? today) >= rereadFrom));
      const unread = link.unreadable.filter(row => !byId.has(row.id) && !rejected.has(row.id) && (row.bookedOn ?? today) >= rereadFrom);
      const ids = [...new Set([...missing.map(row => row.externalTransactionId), ...unread.map(row => row.id)])];
      for (let start = 0; start < ids.length; start += maxIds) {
        collect(await client.listTransactions(credentials, account, { ids: ids.slice(start, start + maxIds) }, signal));
      }
      const withdrawn = missing.filter(row => !byId.has(row.externalTransactionId) && !rejected.has(row.externalTransactionId));
      // Pluggy answers with empty lists, not errors, once the consent ends.
      if (!byId.size && !rejected.size && withdrawn.some(row => !row.removedAt)) return false;

      const storedByExternalId = new Map([...stored].sort((a, b) => Number(isCurrent(a)) - Number(isCurrent(b))).map(row => [row.externalTransactionId, row]));
      // Movements read from a connection that no longer feeds any account can only come back under this one.
      const orphans = stored.filter(row => !isCurrent(row) && !linkedAccounts.has(externalKey(row)));
      // A stored movement is updated wherever its date went. One moved to the future did not happen yet.
      const found = [...byId.values()].filter(({ id, bookedOn }) => bookedOn !== null && (storedByExternalId.has(id) || bookedOn >= fromOn && bookedOn <= today))
        .map(transaction => ({
          ...transaction, description: safeDescription(transaction.description), merchant: transaction.merchantName,
          status: transaction.bookedOn! > today ? "pending" as const : transaction.status,
        }));
      const replaced = pairReplacedPluggyMovements(
        found.filter(transaction => !storedByExternalId.has(transaction.id)),
        [...withdrawn, ...orphans.filter(row => !byId.has(row.externalTransactionId))]
          .map(row => ({ ...row, amountMinor: row.amountMinor.toString(), otherAccount: row.externalAccountId !== link.externalAccountId })),
      );
      const storedById = new Map(stored.map(row => [row.id, row]));
      // In an incomplete collection a new ID may be a stored movement that is missing. It waits for a complete one, since the checkpoint stays.
      const uncertain = [...withdrawn, ...orphans];
      const missingIds = new Set(uncertain.map(row => row.id)), missingAmounts = new Set(uncertain.filter(row => !row.removedAt).map(row => row.amountMinor.toString()));
      const incoming = fresh ? found : found.filter(({ id, amountMinor }) =>
        storedByExternalId.has(id) || !missingIds.has(replaced.get(id) ?? "") && !missingAmounts.has(amountMinor));
      const observations = incoming.map(transaction => ({
        transaction, accountId: link.accountId,
        stored: storedByExternalId.get(transaction.id) ?? storedById.get(replaced.get(transaction.id) ?? "") ?? null,
      }));

      const days = observations.flatMap(({ transaction }) =>
        localKindsForPluggy(transaction.kind).length && isSettledPluggyMovement(transaction) ? [transaction.occurredOn ?? transaction.bookedOn!] : []).sort();
      const history = days.length
        ? await service.transactionHistory(relativeDay(days[0]!, -3), relativeDay(days[days.length - 1]!, 3), { accountId: link.accountId }) : [];
      const listed = new Set(history.map(row => row.id));
      const others = [...new Set(stored.flatMap(row => row.linkedTransactionId && !listed.has(row.linkedTransactionId) ? [row.linkedTransactionId] : []))];
      // An archived account makes its entries unreadable. Only those are skipped, and their links stay as they are.
      const entriesOf = (ids: string[]) => service.transactionsById(ids).catch(error => { if (error instanceof DomainError) return null; throw error; });
      if (others.length) history.push(...await entriesOf(others) ?? (await Promise.all(others.map(id => entriesOf([id])))).flatMap(rows => rows ?? []));
      const reversed = new Set(history.filter(row => row.reversedByTransactionIds.length).map(row => row.id));
      const locals = localCandidates(history, link.accountId);
      const localAmounts = new Map(locals.map(local => [local.id, local.amountMinor]));

      const linkOf = (row: Stored) => row.linkedTransactionId && !reversed.has(row.linkedTransactionId)
        ? row.linkedTransactionId : null;
      const seen = new Set(observations.flatMap(({ stored }) => stored?.id ?? []));
      // An entry already tied to a movement of this account is not offered to another one.
      const gone = new Set(fresh ? withdrawn : []);
      const taken = new Set([...refunded, ...stored.flatMap(row => seen.has(row.id) || isCurrent(row) && !row.removedAt && !gone.has(row) ? linkOf(row) ?? [] : [])]);
      const matches = suggestPluggyReconciliations(observations, locals.filter(local => !taken.has(local.id)));
      const reused = new Set(replaced.values());
      const retired = [...withdrawn, ...orphans].filter(row => !seen.has(row.id) && !reused.has(row.id));
      /** Entries of withdrawn movements with the same amount. The bank may have republished one with another date. */
      const republished = (transaction: PluggyTransaction) => !isSettledPluggyMovement(transaction) ? [] : retired.flatMap(row => {
        const local = locals.find(local => local.id === row.linkedTransactionId && !taken.has(local.id));
        const distance = Math.abs(Date.parse(transaction.bookedOn!) - Date.parse(row.bookedOn ?? transaction.bookedOn!)) / dayMs;
        if (!local || local.amountMinor !== transaction.amountMinor || distance > replacementDays || !localKindsForPluggy(transaction.kind).includes(local.kind)) return [];
        const { id: transactionId, occurredOn, amountMinor, description } = local;
        return [{ distance, candidate: { transactionId, occurredOn, amountMinor, description, score: 40, reasons: ["Valor exato", "Vinculado a uma movimentação que o banco retirou"] } }];
      }).sort((a, b) => a.distance - b.distance).map(({ candidate }) => candidate);

      const changes: Changes = observations.flatMap(({ transaction, stored }, index) => {
        const match = matches[index]!, known = new Set(match.candidates.map(candidate => candidate.transactionId));
        const extra = republished(transaction).filter(candidate => !known.has(candidate.transactionId));
        const candidates = [...match.candidates, ...extra], suggested = extra.length ? "possible_duplicate" as const : match.state;
        const linkedTransactionId = stored && linkOf(stored);
        const amountChanged = stored !== null && stored.amountMinor.toString() !== transaction.amountMinor;
        const unlinked = Boolean(stored?.linkedTransactionId && !linkedTransactionId);
        // An entry recorded in the account that was linked before needs a decision, not a second entry in the new one.
        const moved = linkedTransactionId !== null && stored?.accountId !== link.accountId;
        const decided = stored?.state === "resolved" && !amountChanged && !unlinked && !moved;
        const agrees = linkedTransactionId !== null && localAmounts.get(linkedTransactionId) === transaction.amountMinor;
        const state = decided || agrees ? "resolved" as const : linkedTransactionId ? "divergence" as const : suggested;
        const values = {
          externalTransactionId: transaction.id,
          providerId: transaction.providerId,
          bookedOn: transaction.bookedOn,
          occurredOn: transaction.occurredOn,
          occurredAt: transaction.occurredAt ? new Date(transaction.occurredAt) : null,
          observedAt: startedAt,
          amountMinor: BigInt(transaction.amountMinor),
          description: transaction.description,
          kind: transaction.kind,
          status: transaction.status,
          candidates: state === "resolved" || linkedTransactionId ? [] : candidates,
          state,
          fingerprint: evidenceFingerprint(transaction),
          linkedTransactionId,
          removedAt: null,
        };
        return stored && isCurrent(stored) && stored.accountId === link.accountId && sameValues(stored, values) ? [] : [{ stored, values }];
      });
      // The bank still has these, but not in a form Marvin can read, so the old values cannot be confirmed.
      for (const row of stored) {
        if (!isCurrent(row) || !rejected.has(row.externalTransactionId) || byId.has(row.externalTransactionId) || row.state === "resolved" || !row.removedAt && !isSettledPluggyMovement(row)) continue;
        if (row.removedAt) {
          const change = takeBack(row);
          if (change) changes.push(change);
          continue;
        }
        const { stored: read, values } = unchanged(row);
        changes.push({ stored: read, values: { ...values, observedAt: startedAt, status: "unknown" } });
      }
      const inQueue = (row?: Stored) => row !== undefined && row.state !== "resolved" && !row.removedAt && !(row.deferredUntil && row.deferredUntil > startedAt);
      // Kept with the account and shown to the person, so one unreadable movement does not stop the checkpoint.
      const unreadable = [...new Map([...(fresh ? [] : unread), ...rejected.values()].map(row => [row.id, row])).values()]
        // One still waiting for review already appears in the queue.
        .filter(({ id, bookedOn }) => !byId.has(id) && !inQueue(storedByExternalId.get(id)) && (bookedOn === null || bookedOn >= fromOn && bookedOn <= today))
        .sort((a, b) => (b.bookedOn ?? today).localeCompare(a.bookedOn ?? today));
      if (fresh) for (const row of withdrawn) {
        const held = unreadable.some(({ id, bookedOn }) => !storedByExternalId.has(id) && (!bookedOn || !row.bookedOn || Math.abs(Date.parse(bookedOn) - Date.parse(row.bookedOn)) <= replacementDays * dayMs));
        const change = reused.has(row.id) || row.accountId !== link.accountId ? null : withdrawal(row, startedAt, held);
        if (change) changes.push(change);
      }

      if (signal.aborted) return false;
      // An empty first answer may come before the history does, so the first period is read again next time.
      const checkpointAt = fresh && (byId.size || stored.some(isCurrent)) ? startedAt : null;
      if (!await repository.saveAccountSync(userId, revision, lease, link, changes, checkpointAt, unreadable)) return false;
      retrieved += observations.length;
      completed++;
      return fresh;
    }

    for (const connection of connections) {
      const mapping = links.filter(link => link.connectionId === connection.id);
      if (!mapping.length) continue;
      if (signal.aborted) { failed = true; break; }
      const lease = await repository.claimConnection(userId, connection.id, revision);
      if (!lease) { failed = true; continue; }
      try {
        const item = await client.getItem(credentials, connection.itemId, signal);
        const fresh = item.status === "active" && !item.partial;
        if (!fresh && !(item.status === "attention" && item.lastCollectedAt)) {
          failed = true;
          continue;
        }
        if (!fresh) failed = true;
        const accounts = await client.listAccounts(credentials, connection.itemId, signal);
        for (const link of mapping) {
          const account = accounts.find(account => account.externalAccountId === link.externalAccountId);
          if (!account || signal.aborted) { failed = true; continue; }
          try {
            if (!await syncAccount(link, account, lease, fresh)) failed = true;
          } catch {
            failed = true;
          }
        }
      } catch {
        failed = true;
      } finally {
        await repository.releaseConnection(userId, connection.id, lease);
      }
    }
    pending = await repository.countPendingObservations(userId);
  } catch {
    failed = true;
  }

  const status = failed ? completed > 0 ? "partial" : "failed" : "succeeded";
  const finished = await repository.finishRun(userId, run.requestId, run.leaseToken, { status, pending, retrieved });
  return finished ? summary(finished) : { status: "in_progress", lastRunAt: null, pending: 0, retrieved: 0 };
}

function evidenceFingerprint(transaction: PluggyTransaction): string {
  const { bookedOn, occurredOn, amountMinor, description, kind } = transaction;
  return createHash("sha256").update(JSON.stringify([occurredOn ?? bookedOn, amountMinor, description, kind])).digest("hex");
}
