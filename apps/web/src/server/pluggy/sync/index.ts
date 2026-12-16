import { createHash } from "node:crypto";
import type { PluggySyncSummary } from "@finance/contracts";
import type { createPluggyRepository } from "@finance/db";
import { suggestPluggyReconciliations, type FinanceService, type LocalPluggyTransaction } from "@finance/domain";
import { todayCivil } from "@/components/finance-format";
import type { PluggyClient, PluggyCredentials, PluggyTransaction } from "../client";

type Repository = Pick<ReturnType<typeof createPluggyRepository>,
  "startRun" | "finishRun" | "listConnections" | "listAccountLinks" | "claimConnection" | "releaseConnection"
  | "saveAccountSync" | "listAccountObservationsForSync" | "countPendingObservations">;
type SavedSettings = { userId: string; reconciliationEnabled: boolean; revision: number; fromOn: string | null };
type Link = Awaited<ReturnType<Repository["listAccountLinks"]>>[number];
type Run = NonNullable<Awaited<ReturnType<Repository["finishRun"]>>>;

const dayMs = 86_400_000;
const overlapMs = 3 * dayMs;
const maxKnownObservations = 500;
const maxRunMs = 120_000;

const localKinds = new Set(["income", "expense"]);
const matchableKinds = new Set(["income", "expense", "credit_purchase", "unknown"]);
const controls = /[\p{Cc}\p{Cf}]/gu;
const personalDocument = /\b(?:\d{3}\.?\d{3}\.?\d{3}-?\d{2}|\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2})\b/g;

function safeDescription(value: string): string {
  return value.replace(controls, " ").replace(personalDocument, "[documento]").trim().slice(0, 500) || "Movimento sem descrição";
}

function relativeDay(date: string, delta: number): string {
  return new Date(Date.parse(date + "T00:00:00Z") + delta * dayMs).toISOString().slice(0, 10);
}

function localCandidates(history: Awaited<ReturnType<FinanceService["transactionHistory"]>>, accountId: string): LocalPluggyTransaction[] {
  return history.flatMap(transaction => {
    if (!localKinds.has(transaction.kind) || transaction.reversedByTransactionIds.length || transaction.reversalOfTransactionId) return [];
    const entry = transaction.entries.find(entry => entry.accountId === accountId && entry.currency === "BRL");
    if (!entry) return [];
    return [{
      id: transaction.id,
      accountId,
      kind: transaction.kind === "income" ? "income" : entry.accountType === "credit_card" ? "credit_purchase" : "expense",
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
  service: Pick<FinanceService, "transactionHistory">;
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

    async function syncAccount(link: Link, account: Awaited<ReturnType<typeof client.listAccounts>>[number], lease: string) {
      const filter = link.checkpointAt ? { createdAtFrom: new Date(link.checkpointAt.getTime() - overlapMs).toISOString() } : { from: fromOn, to: today };
      const [transactions, known] = await Promise.all([
        client.listTransactions(credentials, account, filter, signal),
        repository.listAccountObservationsForSync(userId, link.connectionId, link.externalAccountId, maxKnownObservations),
      ]);
      const knownIds = known.map(observation => observation.externalTransactionId);
      const byId = new Map(transactions.map(transaction => [transaction.id, transaction]));
      const missing = knownIds.filter(id => !byId.has(id));
      if (missing.length) {
        for (const transaction of await client.listTransactions(credentials, account, { ids: missing }, signal)) {
          byId.set(transaction.id, transaction);
        }
      }
      const from = fromOn;
      const txs = [...byId.values()].filter(transaction => {
        const date = transaction.bookedOn ?? transaction.occurredOn;
        return date !== null && date >= from && date <= today;
      });
      const days = txs.filter(transaction => matchableKinds.has(transaction.kind) && transaction.status === "posted")
        .map(transaction => transaction.occurredOn ?? transaction.bookedOn!);
      days.sort();
      const history = days.length
        ? await service.transactionHistory(relativeDay(days[0], -3), relativeDay(days[days.length - 1], 3)) : [];
      const observations = txs.map(transaction => ({
        accountId: link.accountId,
        transaction: { ...transaction, description: safeDescription(transaction.description), merchant: transaction.merchantName },
      }));
      const matches = suggestPluggyReconciliations(observations, localCandidates(history, link.accountId));
      const changes = observations.map(({ transaction }, index) => {
        const { id, bookedOn, occurredOn, occurredAt, amountMinor, description, kind, status } = transaction;
        const { candidates, state } = matches[index];
        const fingerprint = evidenceFingerprint(transaction);
        return {
          externalTransactionId: id,
          bookedOn,
          occurredOn,
          occurredAt: occurredAt ? new Date(occurredAt) : null,
          observedAt: startedAt,
          amountMinor: BigInt(amountMinor),
          description,
          kind,
          status,
          candidates,
          state,
          fingerprint,
        };
      });
      if (signal.aborted) return false;
      if (!await repository.saveAccountSync(userId, revision, lease, link, changes, startedAt)) return false;
      retrieved += changes.length;
      completed++;
      return true;
    }

    for (const connection of connections) {
      const mapping = links.filter(link => link.connectionId === connection.id);
      if (!mapping.length) continue;
      if (signal.aborted) { failed = true; break; }
      const lease = await repository.claimConnection(userId, connection.id, revision);
      if (!lease) { failed = true; continue; }
      try {
        const item = await client.getItem(credentials, connection.itemId, signal);
        if (item.status !== "active" && !(item.status === "attention" && item.partial && item.lastCollectedAt)) {
          failed = true;
          continue;
        }
        if (item.partial) failed = true;
        const accounts = await client.listAccounts(credentials, connection.itemId, signal);
        for (const link of mapping) {
          const account = accounts.find(account => account.externalAccountId === link.externalAccountId);
          if (!account || signal.aborted) { failed = true; continue; }
          try {
            if (!await syncAccount(link, account, lease)) failed = true;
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
  const { bookedOn, occurredOn, occurredAt, amountMinor, description, kind, status, merchantName, paymentMethod, billId } = transaction;
  return createHash("sha256")
    .update(JSON.stringify([bookedOn, occurredOn, occurredAt, amountMinor, description, kind, status, merchantName, paymentMethod, billId]))
    .digest("hex");
}
