import { createHash } from "node:crypto";
import {
  pluggyReconciliationObservationSchema,
  pluggyReviewPreviewInputSchema,
  pluggyReviewPreviewSchema,
  previewTransactionResponseSchema,
} from "@finance/contracts";
import { FinanceService, isSettledPluggyMovement, localKindsForPluggy } from "@finance/domain";
import { domainErrorOf, domainErrorStatus } from "../../../lib/api-errors";
import { z } from "zod";
import { todayCivil } from "@/components/finance-format";
import type { PluggyApplication } from "../application";
import { notifyFinanceChanges } from "../../finance-events";
import { PluggyHttpError } from "../http";

type Repository = PluggyApplication["repository"];
type Observation = NonNullable<Awaited<ReturnType<Repository["getObservation"]>>>;
type ReviewInput = z.infer<typeof pluggyReviewPreviewInputSchema>;
type Decision = ReviewInput["decision"];
type Operation = Extract<Decision, { action: "create" }>["operation"];
type Ledger = Pick<FinanceService, "transactionHistory" | "transactionsById" | "previewTransaction">;
type Prepared = Omit<z.infer<typeof storedPreviewSchema>, "input"> & { refund?: Parameters<FinanceService["createRefund"]>[0] };
type LocalTransaction = Awaited<ReturnType<FinanceService["transactionHistory"]>>[number];

const storedPreviewSchema = z.object({
  input: pluggyReviewPreviewInputSchema,
  impact: previewTransactionResponseSchema.nullable(),
  localSignature: z.string().nullable(),
}).strict();

function digest(payload: unknown) {
  const canonical = JSON.stringify(payload, (_key, value) => {
    if (!value || typeof value !== "object" || Array.isArray(value)) return value;
    return Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]]));
  });
  return createHash("sha256").update(canonical).digest("hex");
}

function stale() {
  return new PluggyHttpError("CONFLICT", "A conferência mudou. Abra uma nova prévia para revisar.", 409);
}

function invalid(message: string) {
  return new PluggyHttpError("VALIDATION_ERROR", message, 422);
}

function domainFailure(error: unknown): never {
  const known = domainErrorOf(error);
  if (known) throw new PluggyHttpError(known.code, known.message, domainErrorStatus(known.code));
  throw error;
}

function publicObservation(row: Observation) {
  const observation = pluggyReconciliationObservationSchema.parse({
    id: row.id, externalTransactionId: row.externalTransactionId, connectionId: row.connectionId,
    externalAccountId: row.externalAccountId, accountId: row.accountId, amountMinor: row.amountMinor.toString(),
    occurredAt: row.occurredAt?.toISOString() ?? null, occurredOn: row.occurredOn, bookedOn: row.bookedOn,
    observedAt: row.observedAt.toISOString(), kind: row.kind, status: row.status, state: row.state,
    version: row.version, description: row.description, candidates: row.candidates,
    linkedTransactionId: row.linkedTransactionId, removedAt: row.removedAt?.toISOString() ?? null,
  });
  return { ...observation, proposalContext: row.proposalContext };
}

function dayOffset(day: string, amount: number) {
  return new Date(Date.parse(day + "T00:00:00Z") + amount * 86_400_000).toISOString().slice(0, 10);
}

function matchesEvidence(observation: Observation, transaction: LocalTransaction) {
  if (transaction.reversedByTransactionIds.length || transaction.reversalOfTransactionId) return false;
  const entry = transaction.entries.find(entry => entry.accountId === observation.accountId && entry.currency === "BRL");
  if (!entry || (transaction.kind !== "transfer" && transaction.entries.length !== 1) || entry.amountMinor !== observation.amountMinor) return false;
  const kind = transaction.kind === "expense" && entry.accountType === "credit_card" ? "credit_purchase" : transaction.kind;
  return localKindsForPluggy(observation.kind).some(allowed => allowed === kind);
}

function importCommand(operation: Operation) {
  return { ...operation, source: "import" as const, reviewStatus: "confirmed" as const };
}

/**
 * A card purchase cannot be corrected or cancelled, so an entry that does not match the bank is refunded and the movement is decided again.
 * An entry that answers another movement in any account is only released.
 * An earlier refund can be a movement of the bank itself, so a purchase that has one is left for the person to sort out.
 */
async function prepareRefund(observation: Observation, transactionId: string, ledger: Ledger, linkedElsewhere: ReadonlySet<string>): Promise<Prepared> {
  const linked = observation.linkedTransactionId === transactionId;
  const offered = !observation.linkedTransactionId && observation.candidates.some(row => row.transactionId === transactionId);
  const claimed = linkedElsewhere.has(transactionId);
  if (!linked && (!offered || claimed)) throw stale();
  const [target] = await ledger.transactionsById([transactionId]);
  const entry = target?.entries.find(entry => entry.accountType === "credit_card" && (linked || entry.accountId === observation.accountId));
  if (!target || !entry || target.kind !== "expense") throw invalid("Só compras no cartão são estornadas por aqui. Cancele o lançamento em Transações.");
  if (!observation.removedAt && entry.accountId === observation.accountId && entry.amountMinor === observation.amountMinor) {
    throw invalid("O lançamento corresponde ao banco e não precisa de estorno.");
  }
  const occurredOn = todayCivil();
  const refunded = (await ledger.transactionHistory(target.occurredOn, occurredOn, { accountId: entry.accountId }))
    .some(row => row.kind === "refund" && row.relatedTransactionId === transactionId);
  const localSignature = digest({ id: transactionId, claimed, refunded });
  if (claimed) return { impact: null, localSignature };
  if (refunded) throw invalid("Esta compra já tem um estorno no Marvin. Compare os dois com o extrato. Se estiverem certos, descarte esta pendência.");
  const refund = {
    originalTransactionId: transactionId, accountId: entry.accountId, amountMinor: (-entry.amountMinor).toString(), occurredOn,
    description: `Estorno: ${target.description}`.slice(0, 500), source: "import" as const, reviewStatus: "confirmed" as const,
  };
  return { impact: await ledger.previewTransaction({ ...refund, operation: "refund" }), localSignature, refund };
}

/** `linkedElsewhere` holds entries that already answer another movement of the account. */
export async function preparePluggyDecision(observation: Observation, decision: Decision, ledger: Ledger, linkedElsewhere: ReadonlySet<string> = new Set()): Promise<Prepared> {
  if (decision.action === "refund") return prepareRefund(observation, decision.transactionId, ledger, linkedElsewhere);
  if (decision.action === "defer" || decision.action === "reject") return { impact: null, localSignature: null };
  if (decision.action === "replace") throw invalid("Revise substituições financeiras na tela de lançamentos.");
  const day = observation.occurredOn ?? observation.bookedOn;
  const allowed = decision.action === "link" ? localKindsForPluggy(observation.kind).length > 0
    : ["income", "expense", "credit_purchase"].includes(observation.kind) || decision.action === "create" && observation.kind === "unknown";
  if (!day || observation.removedAt || !isSettledPluggyMovement(observation) || !allowed) {
    throw invalid("Este movimento precisa de revisão manual.");
  }
  // A candidate can be older than the usual three days when the bank republished the movement with another date.
  const days = [dayOffset(day, -3), dayOffset(day, 3), ...observation.candidates.map(row => row.occurredOn)].sort();
  const candidateIds = new Set(observation.candidates.map(row => row.transactionId));
  const matches = (await ledger.transactionHistory(days[0]!, days[days.length - 1]!, { accountId: observation.accountId }))
    .filter(local => candidateIds.has(local.id) || local.occurredOn >= dayOffset(day, -3) && local.occurredOn <= dayOffset(day, 3))
    .filter(local => matchesEvidence(observation, local) && !linkedElsewhere.has(local.id));
  if (decision.action === "create") {
    const operation = decision.operation;
    const accountId = operation.operation === "credit_purchase" ? operation.cardAccountId : operation.accountId;
    const magnitude = observation.amountMinor < 0n ? -observation.amountMinor : observation.amountMinor;
    const amount = operation.operation === "credit_purchase" ? operation.totalAmountMinor : operation.amountMinor;
    const correctDirection = operation.operation === "income" ? observation.amountMinor > 0n : observation.amountMinor < 0n;
    if (accountId !== observation.accountId || (observation.kind !== "unknown" && operation.operation !== observation.kind) || !correctDirection ||
        BigInt(amount) !== magnitude || operation.occurredOn !== day ||
        (operation.postedOn != null && operation.postedOn !== observation.bookedOn)) {
      throw invalid("O lançamento precisa corresponder à conta, data e valor observados.");
    }
    if (observation.linkedTransactionId || matches.some(row => !decision.separateFrom?.includes(row.id))) {
      throw new PluggyHttpError("CONFLICT", "Já há um lançamento correspondente no Marvin. Execute Conferir agora e revise o vínculo.", 409);
    }
    const impact = await ledger.previewTransaction(importCommand(operation));
    return { impact, localSignature: matches.length ? digest(matches.map(row => row.id).sort()) : null };
  }
  const targetId = decision.action === "link" ? decision.transactionId : decision.operation.transactionId;
  const target = matches.find(row => row.id === targetId);
  if (!target || !observation.candidates.some(row => row.transactionId === targetId) ||
      (observation.linkedTransactionId && observation.linkedTransactionId !== targetId)) throw stale();
  if (decision.action === "correct" && (observation.kind === "credit_purchase" ||
      decision.operation.metadata.reviewStatus === "needs_review")) {
    throw invalid("Esta correção não é compatível com o lançamento vinculado.");
  }
  return {
    impact: null,
    localSignature: digest({
      id: target.id, description: target.description, notes: target.notes, counterparty: target.counterpartyName,
      date: target.occurredOn, revisions: target.revisions.map(row => row.id),
    }),
  };
}

export async function listPluggyReview(userId: string, repository: Repository) {
  const settings = await repository.getSettings(userId);
  if (!settings?.reconciliationEnabled) return { observations: [], enabled: false };
  return { observations: (await repository.listObservations(userId)).map(publicObservation), enabled: true };
}

export async function previewPluggyDecision(userId: string, input: ReviewInput, { repository, service }: {
  repository: Repository;
  service: Ledger;
}) {
  const observation = await repository.getObservation(userId, input.observationId);
  if (!observation || observation.state === "resolved" || observation.version !== input.observationVersion) throw stale();
  const links = await repository.listAccountLinks(userId);
  if (!links.some(link => link.connectionId === observation.connectionId && link.externalAccountId === observation.externalAccountId &&
      link.accountId === observation.accountId)) throw stale();
  try {
    const { impact, localSignature } = await preparePluggyDecision(observation, input.decision, service,
      await repository.listLinkedTransactionIds(userId, input.decision.action === "refund" ? null : observation.accountId, observation.id));
    const payload = { input, impact, localSignature };
    const preview = await repository.createPreview(userId, {
      observationId: input.observationId,
      observationVersion: input.observationVersion,
      action: input.decision.action,
      payload,
      payloadHash: digest(payload),
    });
    if (!preview) throw stale();
    return pluggyReviewPreviewSchema.parse({
      ...input, previewId: preview.id, expiresAt: preview.expiresAt.toISOString(), impact,
    });
  } catch (error) {
    return domainFailure(error);
  }
}

export async function confirmPluggyDecision(userId: string, previewId: string, { repository, spaceId, username }: { repository: Repository; spaceId: string; username: string }) {
  try {
    const result = await repository.commitPreview(userId, previewId, async (preview, observation, finance, linkedElsewhere) => {
      const payload = storedPreviewSchema.safeParse(preview.payload);
      if (!payload.success || digest(payload.data) !== preview.payloadHash ||
          payload.data.input.observationId !== observation.id || payload.data.input.observationVersion !== observation.version ||
          payload.data.input.decision.action !== preview.action) throw stale();
      const { decision } = payload.data.input;
      const service = new FinanceService({ transaction: work => work(finance) });
      const prepared = await preparePluggyDecision(observation, decision, service, linkedElsewhere);
      if (digest(prepared.impact) !== digest(payload.data.impact) || prepared.localSignature !== payload.data.localSignature) throw stale();
      const key = `pluggy-review:${previewId}`;
      if (decision.action === "link") return { value: false, transactionId: decision.transactionId };
      if (decision.action === "correct") {
        // Accepting the bank evidence is the review, so the entry leaves the "needs review" state.
        const { metadata } = decision.operation;
        await service.correctTransaction({ ...decision.operation, metadata: { ...metadata, reviewStatus: "confirmed" } }, key, { actor: username, source: "import" });
        return { value: true, transactionId: decision.operation.transactionId };
      }
      if (decision.action === "refund") {
        const created = prepared.refund && (await service.createRefund(prepared.refund, key)).value.id;
        return { value: created !== undefined, transactionId: created, releasedId: decision.transactionId };
      }
      if (decision.action !== "create") return { value: false };
      const command = importCommand(decision.operation);
      switch (command.operation) {
        case "income": return { value: true, transactionId: (await service.createIncome(command, key)).value.id };
        case "expense": return { value: true, transactionId: (await service.createExpense(command, key)).value.id };
        case "credit_purchase": return { value: true, transactionId: (await service.createCreditPurchase(command, key)).value.transaction.id };
      }
    });
    if (result.status === "stale") throw stale();
    if (result.status === "applied" && result.value) notifyFinanceChanges(spaceId);
    return { transactionId: result.transactionId };
  } catch (error) {
    return domainFailure(error);
  }
}
