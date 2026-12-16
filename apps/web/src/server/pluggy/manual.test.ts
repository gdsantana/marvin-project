import assert from "node:assert/strict";
import { test } from "node:test";
import { previewTransactionSchema } from "@finance/contracts";
import type { createPluggyManualGuard, PluggyManualEvidence } from "@finance/db";
import type { FinanceService, TransactionContext } from "@finance/domain";
import { PluggyPossibleDuplicateError, withManualPluggyGuard } from "./manual";
import { POST as post } from "../../app/api/v1/[...path]/route";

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

test("the generic MCP write route returns a typed conflict without exposing an override", async () => {
  const { guard } = harness();
  const runtime = globalThis as typeof globalThis & {
    marvinFinance?: unknown;
    marvinRepository?: unknown;
    marvinPluggyManualGuard?: unknown;
  };
  const previous = [runtime.marvinFinance, runtime.marvinRepository, runtime.marvinPluggyManualGuard];
  const previousToken = process.env.MCP_API_TOKEN;
  process.env.MCP_API_TOKEN = "synthetic-mcp-token-for-duplicate-test";
  runtime.marvinFinance = {
    createExpense() { throw new Error("must not mutate"); },
    transactionHistory() { throw new Error("must not read history for a conflict"); },
  };
  runtime.marvinRepository = {};
  runtime.marvinPluggyManualGuard = guard;
  try {
    const response = await post(new Request("http://localhost/api/v1/transactions/expense", {
      method: "POST",
      headers: { authorization: `Bearer ${process.env.MCP_API_TOKEN}`, "idempotency-key": "manual-write" },
      body: JSON.stringify(input),
    }), { params: Promise.resolve({ path: ["transactions", "expense"] }) });
    assert.equal(response.status, 409);
    const body = await response.json();
    assert.equal(body.error.code, "PLUGGY_POSSIBLE_DUPLICATE");
    assert.equal(body.error.details.confirmationToken, undefined);
    assert.deepEqual(body.error.details.matches, [{ transactionId: transaction, occurredOn: "2026-12-04", amountMinor: "-2000" }]);
  } finally {
    [runtime.marvinFinance, runtime.marvinRepository, runtime.marvinPluggyManualGuard] = previous;
    if (previousToken === undefined) delete process.env.MCP_API_TOKEN;
    else process.env.MCP_API_TOKEN = previousToken;
  }
});
