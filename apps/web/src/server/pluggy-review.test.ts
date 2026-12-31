import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import type { createPluggyRepository } from "@finance/db";
import type { FinanceService } from "@finance/domain";
import { pluggyReviewPreviewInputSchema, type PreviewTransactionOutput } from "@finance/contracts";
import { preparePluggyDecision } from "./pluggy/review";

type Observation = NonNullable<Awaited<ReturnType<ReturnType<typeof createPluggyRepository>["getObservation"]>>>;
type History = Awaited<ReturnType<FinanceService["transactionHistory"]>>;

const observation: Observation = {
  id: randomUUID(), userId: randomUUID(), connectionId: randomUUID(), externalAccountId: randomUUID(),
  externalTransactionId: randomUUID(), accountId: randomUUID(), occurredAt: null, observedAt: new Date(),
  bookedOn: "2026-08-01", occurredOn: "2026-08-01", amountMinor: -100n, description: "Loja",
  kind: "expense", status: "posted", state: "missing_local", candidates: [], fingerprint: "a".repeat(64),
  version: 1, proposalContext: null, linkedTransactionId: null, providerId: null, removedAt: null, deferredUntil: null,
};
const impact: PreviewTransactionOutput = {
  kind: "expense", operation: "expense", allocations: [{ categoryId: null, amountMinor: "-100" }],
  entries: [{ accountId: observation.accountId, amountMinor: "-100" }],
};
const operation = {
  operation: "expense" as const, accountId: observation.accountId, occurredOn: observation.occurredOn!,
  amountMinor: "100", description: "Confirmação", paymentMethod: "debit" as const,
  allocations: [{ categoryId: null, amountMinor: "100" }],
};

test("Pluggy preview preserves observed account, date, kind, and signed amount", async () => {
  const ledger = { transactionHistory: async () => [], transactionsById: async () => [], previewTransaction: async () => impact };
  const result = await preparePluggyDecision(observation, { action: "create", operation }, ledger);
  assert.deepEqual(result, { impact, localSignature: null });
  for (const changes of [{ accountId: randomUUID() }, { amountMinor: "101" }, { occurredOn: "2026-08-02" }]) {
    await assert.rejects(preparePluggyDecision(observation, {
      action: "create", operation: { ...operation, ...changes },
    }, ledger), /corresponder/);
  }
  for (const evidence of [{ amountMinor: 100n }, { kind: "income" as const }, { bookedOn: "2026-08-03", occurredOn: null }]) {
    await assert.rejects(preparePluggyDecision({ ...observation, ...evidence }, { action: "create", operation }, ledger), /corresponder/);
  }
  await assert.rejects(preparePluggyDecision(observation, { action: "create", operation: { ...operation, postedOn: "2026-08-02" } }, ledger), /corresponder/);
  await assert.rejects(preparePluggyDecision({ ...observation, linkedTransactionId: randomUUID() }, { action: "create", operation }, ledger), /correspondente/);
  await assert.rejects(preparePluggyDecision({ ...observation, status: "pending" }, { action: "create", operation }, ledger), /revisão manual/);
  assert.equal(pluggyReviewPreviewInputSchema.safeParse({
    observationId: observation.id, observationVersion: observation.version, decision: { action: "create", operation: { ...operation, source: "hermes" } },
  }).success, false);
});

test("existing local match blocks create and can only be linked as a current candidate", async () => {
  const transactionId = randomUUID();
  const matched: History[number] = {
    id: transactionId, occurredOn: "2026-08-01", postedOn: null, kind: "expense", paymentMethod: "debit",
    description: "Loja", counterpartyName: null, notes: null, source: "manual", reviewStatus: "confirmed",
    relatedTransactionId: null, reversalOfTransactionId: null, reversedByTransactionIds: [], canReverse: true,
    entries: [{ id: randomUUID(), transactionId, accountId: observation.accountId, accountName: "Test", accountType: "checking", currency: "BRL", amountMinor: -100n }],
    allocations: [], revisions: [],
  };
  const ledger = { transactionHistory: async () => [matched], transactionsById: async () => [], previewTransaction: async () => impact };
  await assert.rejects(preparePluggyDecision(observation, { action: "create", operation }, ledger), /correspondente/);
  await assert.rejects(preparePluggyDecision(observation, { action: "link", transactionId }, ledger), /nova prévia/);
  const candidate = { transactionId, occurredOn: matched.occurredOn, amountMinor: "-100", score: 65, description: "Loja", reasons: ["Valor exato"] };
  const result = await preparePluggyDecision({ ...observation, candidates: [candidate] }, { action: "link", transactionId }, ledger);
  assert.match(result.localSignature ?? "", /^[0-9a-f]{64}$/);
  assert.equal(result.impact, null);
  // Reversed, moved, split or already claimed entries are no longer the same evidence.
  const [entry] = matched.entries;
  for (const change of [{ reversedByTransactionIds: [randomUUID()] }, { reversalOfTransactionId: randomUUID() }, { kind: "income" as const }, { entries: [{ ...entry!, amountMinor: -101n }] },
    { entries: [{ ...entry!, accountId: randomUUID() }] }, { entries: [entry!, { ...entry!, accountId: randomUUID() }] }]) {
    await assert.rejects(preparePluggyDecision({ ...observation, candidates: [candidate] }, { action: "link", transactionId }, { ...ledger, transactionHistory: async () => [{ ...matched, ...change }] }), /nova prévia/);
  }
  await assert.rejects(preparePluggyDecision({ ...observation, candidates: [candidate], linkedTransactionId: randomUUID() }, { action: "link", transactionId }, ledger), /nova prévia/);
  const correct = (reviewStatus?: "needs_review") => ({ action: "correct" as const, operation: { transactionId, reason: "Nome", metadata: { description: "Loja", ...(reviewStatus && { reviewStatus }) } } });
  assert.ok((await preparePluggyDecision({ ...observation, candidates: [candidate] }, correct(), ledger)).localSignature);
  await assert.rejects(preparePluggyDecision({ ...observation, candidates: [candidate] }, correct("needs_review"), ledger), /compatível/);
  const unknown = { ...observation, kind: "unknown" as const, candidates: [candidate] };
  assert.equal((await preparePluggyDecision(unknown, { action: "link", transactionId }, ledger)).impact, null);
  await assert.rejects(preparePluggyDecision(unknown, { action: "create", operation }, ledger), /correspondente/);
  // Two equal purchases on one day: the first entry is taken, or the user says it is another movement.
  assert.deepEqual(await preparePluggyDecision(unknown, { action: "create", operation }, ledger, new Set([transactionId])), { impact, localSignature: null });
  await assert.rejects(preparePluggyDecision({ ...observation, candidates: [candidate] }, { action: "link", transactionId }, ledger, new Set([transactionId])), /nova prévia/);
  const separate = await preparePluggyDecision({ ...observation, status: "open_bill" }, { action: "create", separateFrom: [transactionId], operation }, ledger);
  assert.match(separate.localSignature ?? "", /^[0-9a-f]{64}$/);
  await assert.rejects(preparePluggyDecision({ ...observation, removedAt: new Date() }, { action: "create", separateFrom: [transactionId], operation }, ledger), /revisão manual/);
  await assert.rejects(preparePluggyDecision(observation, { action: "create", separateFrom: [randomUUID()], operation }, ledger), /correspondente/, "a pessoa não viu este lançamento");
  // A bill payment is a transfer in the ledger.
  const payment = { ...matched, kind: "transfer" as const, entries: [entry!, { ...entry!, accountId: randomUUID(), amountMinor: 100n }] };
  const paid = { ...observation, kind: "statement_payment" as const, candidates: [candidate] };
  assert.ok((await preparePluggyDecision(paid, { action: "link", transactionId }, { ...ledger, transactionHistory: async () => [payment] })).localSignature);
  await assert.rejects(preparePluggyDecision(paid, { action: "create", operation }, ledger), /revisão manual/);
});
