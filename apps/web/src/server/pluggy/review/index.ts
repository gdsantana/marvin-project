import { createHash } from "node:crypto";
import {
  pluggyReconciliationObservationSchema,
  pluggyReviewPreviewInputSchema,
  pluggyReviewPreviewSchema,
  previewTransactionResponseSchema,
} from "@finance/contracts";
import { DomainError, FinanceService } from "@finance/domain";
import { z } from "zod";
import { pluggyApplication } from "../application";
import { notifyFinanceChanges } from "../../finance-events";
import { PluggyHttpError } from "../http";

type Repository = ReturnType<typeof pluggyApplication>["repository"];
type Observation = NonNullable<Awaited<ReturnType<Repository["getObservation"]>>>;
type ReviewInput = z.infer<typeof pluggyReviewPreviewInputSchema>;
type Decision = ReviewInput["decision"];
type Operation = Extract<Decision, { action: "create" }>["operation"];
type Ledger = Pick<FinanceService, "transactionHistory" | "previewTransaction">;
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
  if (error instanceof DomainError) {
    const status = error.code === "CONFLICT" || error.code === "IDEMPOTENCY_CONFLICT" ? 409 : 422;
    throw new PluggyHttpError(error.code, error.message, status);
  }
  throw error;
}

function publicObservation(row: Observation) {
  const observation = pluggyReconciliationObservationSchema.parse({
    id: row.id, externalTransactionId: row.externalTransactionId, connectionId: row.connectionId,
    externalAccountId: row.externalAccountId, accountId: row.accountId, amountMinor: row.amountMinor.toString(),
    occurredAt: row.occurredAt?.toISOString() ?? null, occurredOn: row.occurredOn, bookedOn: row.bookedOn,
    observedAt: row.observedAt.toISOString(), kind: row.kind, status: row.status, state: row.state,
    version: row.version, description: row.description, candidates: row.candidates,
  });
  return { ...observation, proposalContext: row.proposalContext };
}

function dayOffset(day: string, amount: number) {
  return new Date(Date.parse(day + "T00:00:00Z") + amount * 86_400_000).toISOString().slice(0, 10);
}

function matchesEvidence(observation: Observation, transaction: LocalTransaction) {
  if (transaction.reversedByTransactionIds.length || transaction.reversalOfTransactionId) return false;
  const entry = transaction.entries.find(entry => entry.accountId === observation.accountId && entry.currency === "BRL");
  if (!entry || transaction.entries.length !== 1 || entry.amountMinor !== observation.amountMinor) return false;
  const kind = transaction.kind === "expense" && entry.accountType === "credit_card" ? "credit_purchase" : transaction.kind;
  if (observation.kind === "unknown") return kind === "income" || kind === "expense" || kind === "credit_purchase";
  return kind === observation.kind;
}

function importCommand(operation: Operation) {
  return { ...operation, source: "import" as const, reviewStatus: "confirmed" as const };
}

export async function preparePluggyDecision(observation: Observation, decision: Decision, ledger: Ledger) {
  if (decision.action === "defer" || decision.action === "reject") return { impact: null, localSignature: null };
  if (decision.action === "replace") throw invalid("Revise substituições financeiras na tela de lançamentos.");
  const day = observation.occurredOn ?? observation.bookedOn;
  const canLinkUnknown = decision.action === "link" && observation.kind === "unknown";
  if (!day || observation.status !== "posted" || (!canLinkUnknown && !["income", "expense", "credit_purchase"].includes(observation.kind))) {
    throw invalid("Este movimento precisa de revisão manual.");
  }
  const matches = (await ledger.transactionHistory(dayOffset(day, -3), dayOffset(day, 3)))
    .filter(local => matchesEvidence(observation, local));
  if (decision.action === "create") {
    const operation = decision.operation;
    const accountId = operation.operation === "credit_purchase" ? operation.cardAccountId : operation.accountId;
    const magnitude = observation.amountMinor < 0n ? -observation.amountMinor : observation.amountMinor;
    const amount = operation.operation === "credit_purchase" ? operation.totalAmountMinor : operation.amountMinor;
    const correctDirection = operation.operation === "income" ? observation.amountMinor > 0n : observation.amountMinor < 0n;
    if (accountId !== observation.accountId || operation.operation !== observation.kind || !correctDirection ||
        BigInt(amount) !== magnitude || operation.occurredOn !== day ||
        (operation.postedOn != null && operation.postedOn !== observation.bookedOn)) {
      throw invalid("O lançamento precisa corresponder à conta, data e valor observados.");
    }
    if (matches.length || observation.linkedTransactionId) {
      throw new PluggyHttpError("CONFLICT", "Já há um lançamento correspondente. Revise o vínculo antes de continuar.", 409);
    }
    const impact = await ledger.previewTransaction(importCommand(operation));
    return { impact, localSignature: null };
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
    const result = await preparePluggyDecision(observation, input.decision, service);
    const payload = { input, ...result };
    const preview = await repository.createPreview(userId, {
      observationId: input.observationId,
      observationVersion: input.observationVersion,
      action: input.decision.action,
      payload,
      payloadHash: digest(payload),
    });
    if (!preview) throw stale();
    return pluggyReviewPreviewSchema.parse({
      ...input, previewId: preview.id, expiresAt: preview.expiresAt.toISOString(), impact: result.impact,
    });
  } catch (error) {
    return domainFailure(error);
  }
}

export async function confirmPluggyDecision(userId: string, previewId: string, repository: Repository) {
  try {
    const result = await repository.commitPreview(userId, previewId, async (preview, observation, finance) => {
      const payload = storedPreviewSchema.safeParse(preview.payload);
      if (!payload.success || digest(payload.data) !== preview.payloadHash ||
          payload.data.input.observationId !== observation.id || payload.data.input.observationVersion !== observation.version ||
          payload.data.input.decision.action !== preview.action) throw stale();
      const { decision } = payload.data.input;
      const service = new FinanceService({ transaction: work => work(finance) });
      const prepared = await preparePluggyDecision(observation, decision, service);
      if (digest(prepared.impact) !== digest(payload.data.impact) || prepared.localSignature !== payload.data.localSignature) throw stale();
      const key = `pluggy-review:${previewId}`;
      if (decision.action === "link") return { value: false, transactionId: decision.transactionId };
      if (decision.action === "correct") {
        // Accepting the bank evidence is the review, so the entry leaves the "needs review" state.
        const { metadata } = decision.operation;
        await service.correctTransaction({ ...decision.operation, metadata: { ...metadata, reviewStatus: "confirmed" } }, key, { actor: "local-user", source: "import" });
        return { value: true, transactionId: decision.operation.transactionId };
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
    if (result.status === "applied" && result.value) notifyFinanceChanges();
    return { transactionId: result.transactionId };
  } catch (error) {
    return domainFailure(error);
  }
}
