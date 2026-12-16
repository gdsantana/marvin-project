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
  version: 1, proposalContext: null, linkedTransactionId: null,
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
  const ledger = { transactionHistory: async () => [], previewTransaction: async () => impact };
  const result = await preparePluggyDecision(observation, { action: "create", operation }, ledger);
  assert.deepEqual(result, { impact, localSignature: null });
  for (const changes of [{ accountId: randomUUID() }, { amountMinor: "101" }, { occurredOn: "2026-08-02" }]) {
    await assert.rejects(preparePluggyDecision(observation, {
      action: "create", operation: { ...operation, ...changes },
    }, ledger), /corresponder/);
  }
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
  const ledger = { transactionHistory: async () => [matched], previewTransaction: async () => impact };
  await assert.rejects(preparePluggyDecision(observation, { action: "create", operation }, ledger), /correspondente/);
  await assert.rejects(preparePluggyDecision(observation, { action: "link", transactionId }, ledger), /nova prévia/);
  const candidate = { transactionId, occurredOn: matched.occurredOn, amountMinor: "-100", score: 65, description: "Loja", reasons: ["Valor exato"] };
  const result = await preparePluggyDecision({ ...observation, candidates: [candidate] }, { action: "link", transactionId }, ledger);
  assert.match(result.localSignature ?? "", /^[0-9a-f]{64}$/);
  assert.equal(result.impact, null);
  const unknown = { ...observation, kind: "unknown" as const, candidates: [candidate] };
  assert.equal((await preparePluggyDecision(unknown, { action: "link", transactionId }, ledger)).impact, null);
  await assert.rejects(preparePluggyDecision(unknown, { action: "create", operation }, ledger), /revisão manual/);
});

test("Pluggy review confirmation rejects the MCP bearer before using finance storage", async () => {
  const previous = process.env.MCP_API_TOKEN;
  process.env.MCP_API_TOKEN = "test-review-token";
  try {
    const { POST } = await import("../app/api/integrations/pluggy/review/route");
    const response = await POST(new Request("https://marvin.test/api/integrations/pluggy/review", {
      method: "POST",
      headers: { authorization: "Bearer test-review-token", "idempotency-key": randomUUID() },
      body: JSON.stringify({ previewId: randomUUID() }),
    }));
    assert.equal(response.status, 403);
    assert.equal(response.headers.get("Cache-Control"), "no-store");
  } finally {
    if (previous === undefined) delete process.env.MCP_API_TOKEN;
    else process.env.MCP_API_TOKEN = previous;
  }
});
