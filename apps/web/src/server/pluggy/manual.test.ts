import assert from "node:assert/strict";
import { test } from "node:test";
import { openApi } from "../test-api";
import { previewTransactionSchema } from "@finance/contracts";
import type { createPluggyManualGuard, PluggyManualEvidence } from "@finance/db";
import type { FinanceService, TransactionContext } from "@finance/domain";
import { PluggyPossibleDuplicateError, withManualPluggyGuard } from "./manual";

const account = "45b69850-aded-442f-a8b9-00000000000b";
const transaction = "45b69850-aded-442f-a8b9-000000000015";
const input = previewTransactionSchema.parse({
  operation: "expense", occurredOn: "2026-12-04", description: "Nova compra", accountId: account,
  amountMinor: "2000", paymentMethod: "debit", allocations: [{ categoryId: null, amountMinor: "2000" }],
});
const web = { client: "web" as const, userId: "owner" };
const service = {} as FinanceService;

function request(csrf?: string, token?: string, key: string | null = "manual-write") {
  const headers = new Headers();
  if (csrf) headers.set("x-csrf-token", csrf);
  if (token) headers.set("x-pluggy-confirm-separate", token);
  if (key) headers.set("idempotency-key", key);
  return new Request("http://localhost/api/v1/transactions/expense", { headers });
}

function harness() {
  let revision = 1;
  const evidence: PluggyManualEvidence = {
    userId: web.userId,
    revision,
    matches: [{ transactionId: transaction, occurredOn: "2026-12-04", amountMinor: "-2000" }],
    observationVersions: [{ id: "observation", version: 1 }],
  };
  const inputs: Parameters<ReturnType<typeof createPluggyManualGuard>>[0][] = [];
  const guard: ReturnType<typeof createPluggyManualGuard> = async (input, approves, run) => {
    inputs.push(input);
    const match = { ...evidence, revision };
    if (!approves(match)) return { type: "duplicate", evidence: match };
    return { type: "completed", value: await run({} as TransactionContext) };
  };
  return { guard, inputs, rotate: () => { revision++; } };
}

async function confirmation(guard: ReturnType<typeof createPluggyManualGuard>) {
  let token = "";
  await assert.rejects(withManualPluggyGuard(guard, web, request("session-a"), input,
    undefined, service, async () => { throw new Error("should not mutate before approval"); }), error => {
    assert.ok(error instanceof PluggyPossibleDuplicateError);
    assert.deepEqual(error.details.matches, [{ transactionId: transaction, occurredOn: "2026-12-04", amountMinor: "-2000" }]);
    token = error.details.confirmationToken ?? "";
    assert.ok(token);
    return true;
  });
  return token;
}

test("Web can confirm an unchanged duplicate warning from preview when committing", async () => {
  const { guard, inputs } = harness();
  const token = await confirmation(guard);
  let committed = false;
  const result = await withManualPluggyGuard(guard, web, request("session-a", token), input, "manual-write", service, async () => {
    committed = true;
    return "written";
  });
  assert.equal(committed, true);
  assert.equal(result, "written");
  assert.deepEqual(inputs[1], {
    accountId: account, amountMinor: -2000n, kind: "expense", occurredOn: "2026-12-04", idempotencyKey: "manual-write", userId: web.userId,
  });
});

test("confirmation is bound to session, full payload, idempotency key and current observation version", async () => {
  const { guard, rotate } = harness();
  const token = await confirmation(guard);
  const run = async () => { throw new Error("must not mutate"); };
  await assert.rejects(withManualPluggyGuard(guard, web, request("session-b", token), input, "manual-write", service, run), PluggyPossibleDuplicateError);
  await assert.rejects(withManualPluggyGuard(guard, web, request("session-a", token), { ...input, description: "Alterado" }, "manual-write", service, run), PluggyPossibleDuplicateError);
  await assert.rejects(withManualPluggyGuard(guard, web, request("session-a", token, "new-key"), input, "new-key", service, run), PluggyPossibleDuplicateError);
  rotate();
  await assert.rejects(withManualPluggyGuard(guard, web, request("session-a", token), input, "manual-write", service, run), PluggyPossibleDuplicateError);
});

test("MCP cannot use or acquire a Web duplicate override", async () => {
  const { guard } = harness();
  const token = await confirmation(guard);
  await assert.rejects(withManualPluggyGuard(guard, { client: "mcp" }, request("session-a", token), input,
    "manual-write", service, async () => { throw new Error("must not mutate"); }), error => {
    assert.ok(error instanceof PluggyPossibleDuplicateError);
    assert.equal(error.details.confirmationToken, undefined);
    return true;
  });
});

test("a preview without idempotency key exposes matches without a confirmation", async () => {
  const { guard } = harness();
  await assert.rejects(withManualPluggyGuard(guard, web, request("session-a", undefined, null), input, undefined, service,
    async () => { throw new Error("must not mutate"); }), error => {
    assert.ok(error instanceof PluggyPossibleDuplicateError);
    assert.equal(error.details.confirmationToken, undefined);
    assert.equal(error.details.matches.length, 1);
    return true;
  });
});

test("the generic MCP write route returns a typed conflict without exposing an override", async t => {
  const refuse = () => { throw new Error("must not reach the ledger"); };
  const { post } = openApi(t, { marvinPluggyManualGuard: harness().guard, marvinFinance: { createExpense: refuse, transactionsById: refuse } });
  const { status, body } = await post("transactions/expense", input, { as: "mcp" });
  assert.deepEqual([status, body.error.code], [409, "PLUGGY_POSSIBLE_DUPLICATE"]);
  assert.deepEqual(body.error.details, { matches: [{ transactionId: transaction, occurredOn: "2026-12-04", amountMinor: "-2000" }] });
});
