import assert from "node:assert/strict";
import test, { after, before, beforeEach, describe, type TestContext } from "node:test";
import { send, session, setForTest, openApi, type Send } from "../test-api";
import { createFinanceRepository, createPluggyManualGuard, createPluggyRepository } from "@finance/db";
import { createTestSchema, testDatabaseUrl } from "@finance/db/testing";
import { FinanceService } from "@finance/domain";
import { PATCH as saveSettings, GET as readSettings } from "../../app/api/integrations/pluggy/settings/route";
import { GET as readConnections, PATCH as saveLinks, POST as addConnection } from "../../app/api/integrations/pluggy/connections/route";
import { GET as listReview, POST as confirmReview } from "../../app/api/integrations/pluggy/review/route";
import { POST as previewReview } from "../../app/api/integrations/pluggy/review/preview/route";
import { POST as scheduledSync } from "../../app/api/v1/pluggy/sync/route";
import { POST as manualSync } from "../../app/api/integrations/pluggy/sync/route";
import { GET as agentList, POST as agentPropose } from "../../app/api/v1/pluggy/agent/route";
import { financeRevision } from "../finance-events";
import { pluggyClient, type PluggyTransaction } from "./client";

const clientId = "45b69850-aded-442f-a8b9-0000000000aa", itemId = "45b69850-aded-442f-a8b9-000000000001", externalAccountId = "45b69850-aded-442f-a8b9-00000000000b";
const syncToken = "s".repeat(48), agentToken = "p".repeat(48), day = "2026-12-04";

describe("Pluggy review through the routes, on PostgreSQL", { skip: !testDatabaseUrl }, () => {
  let database: Awaited<ReturnType<typeof createTestSchema>>;
  before(async () => { database = await createTestSchema(); });
  after(() => database.close());
  beforeEach(async () => {
    await database.pool.query("TRUNCATE auth_users, accounts, transactions, idempotency_claims CASCADE");
    await database.pool.query("INSERT INTO auth_users (id, username, password_hash) VALUES ($1, 'owner', 'unused')", [session.userId]);
  });

  /** Connects a bank account whose statement holds one purchase, and collects it. Only the provider is simulated. */
  async function collect(t: TestContext, change: Partial<PluggyTransaction> = {}) {
    t.mock.timers.enable({ apis: ["Date"], now: new Date(`${day}T15:00:00Z`) });
    const repository = createFinanceRepository(database.db), service = new FinanceService(repository);
    const api = openApi(t, { marvinRepository: repository, marvinFinance: service, marvinPluggyRepository: createPluggyRepository(database.db), marvinPluggyManualGuard: createPluggyManualGuard(database.db) });
    setForTest(t, process.env, { PLUGGY_ENCRYPTION_KEY: Buffer.alloc(32, 1).toString("base64url"), PLUGGY_ENCRYPTION_KEY_VERSION: "1", PLUGGY_SYNC_TOKEN: syncToken, PLUGGY_AGENT_API_TOKEN: agentToken });
    const transaction: PluggyTransaction = {
      id: "45b69850-aded-442f-a8b9-000000000016", externalAccountId, bookedOn: day, occurredOn: day, occurredAt: null, description: "Padaria", amountMinor: "-2000", kind: "expense", status: "posted",
      providerId: null, createdAt: `${day}T12:00:00.000Z`, updatedAt: `${day}T12:00:00.000Z`, category: null, merchantName: null, paymentMethod: null, billId: null, ...change,
    };
    t.mock.method(pluggyClient, "validateCredentials", async () => undefined);
    t.mock.method(pluggyClient, "getItem", async () => ({ id: itemId, status: "active", partial: false, consentExpiresAt: null, lastCollectedAt: `${day}T12:00:00.000Z` }));
    t.mock.method(pluggyClient, "listAccounts", async () => [{ externalAccountId, name: "Conta corrente", type: "bank", currency: "BRL", balanceMinor: "1000", collectedAt: null }]);
    t.mock.method(pluggyClient, "listTransactions", async () => [transaction]);
    const accountId = await service.createAccount({ name: "Conta", type: "checking", currency: "BRL", openingBalanceMinor: 100000n, openingDate: "2026-01-01", institutionId: null }, "bank");
    const ok = async (answer: ReturnType<typeof send>) => { const { status, text, body } = await answer; assert.ok(status < 300, `${status} ${text}`); return body.data; };
    await ok(send(saveSettings, "/", { method: "PATCH", body: { clientId, clientSecret: "provider-secret", reconciliationEnabled: true, fromOn: "2026-12-01" } }));
    const { id: connectionId } = await ok(send(addConnection, "/", { method: "POST", body: { itemId, name: "Banco" } }));
    await ok(send(saveLinks, "/", { method: "PATCH", body: { connectionId, externalAccountId, accountId } }));
    let requests = 0;
    const sync = () => ok(send(manualSync, "/", { method: "POST", body: { requestId: `45b69850-aded-442f-a8b9-0000000001${String(++requests).padStart(2, "0")}` } }));
    const collected = await sync();
    const pending = async () => (await ok(send(listReview, "/"))).observations;
    const preview = async (decision: object, version?: number) => {
      const [row] = await pending();
      return send(previewReview, "/", { method: "POST", body: { observationId: row.id, observationVersion: version ?? row.version, decision } });
    };
    const confirm = (previewId: string, options: Send = {}) => send(confirmReview, "/", { method: "POST", body: { previewId }, key: "confirm", ...options });
    const history = () => service.transactionHistory("2026-12-01", "2026-12-31");
    const operation = { operation: "expense", accountId, occurredOn: day, amountMinor: "2000", description: "Padaria", paymentMethod: "debit", allocations: [{ categoryId: null, amountMinor: "2000" }] };
    return { api, service, accountId, connectionId, transaction, collected, ok, sync, pending, preview, confirm, history, operation };
  }

  test("a purchase missing from the ledger is previewed, confirmed once and leaves the queue", async t => {
    const { service, accountId, connectionId, collected, ok, pending, preview, confirm, history, operation, sync } = await collect(t);
    assert.deepEqual(collected, { status: "succeeded", lastRunAt: collected.lastRunAt, retrieved: 1, pending: 1 });
    const settings = await send(readSettings, "/");
    assert.deepEqual([settings.body.data.configured, settings.body.data.clientId], [true, clientId]);
    assert.doesNotMatch(settings.text, /secret/i);
    assert.deepEqual((await ok(send(readConnections, "/"))).map((row: { id: string; accounts: Array<{ linkedAccountId: string }> }) => [row.id, row.accounts[0]!.linkedAccountId]), [[connectionId, accountId]]);
    assert.deepEqual((await pending()).map((row: { state: string; amountMinor: string }) => [row.state, row.amountMinor]), [["missing_local", "-2000"]]);

    const { previewId, impact } = await ok(preview({ action: "create", operation }));
    assert.deepEqual(impact.entries, [{ accountId, amountMinor: "-2000" }]);
    assert.equal((await history()).length, 0, "a prévia não grava");
    assert.equal((await confirm(previewId, { key: "" })).status, 400);
    const revision = financeRevision(), results = await Promise.all([confirm(previewId), confirm(previewId)]);
    assert.deepEqual(results.map(row => row.status), [200, 200], results.map(row => row.text).join());
    assert.notEqual(financeRevision(), revision);
    const [created, ...others] = await history();
    assert.deepEqual([others.length, created!.source, created!.reviewStatus, results.map(row => row.body.data.transactionId)], [0, "import", "confirmed", [created!.id, created!.id]]);
    assert.equal(await service.accountBalance(accountId), 98000n);
    assert.deepEqual(await pending(), []);
    await sync();
    assert.deepEqual(await pending(), [], "a mesma evidência não volta para a fila");
  });

  test("a manual entry can only be linked or corrected, and changes after the preview cancel the confirmation", async t => {
    const { api, service, accountId, sync, pending, preview, confirm, history, operation, ok } = await collect(t);
    const local = (await service.createExpense({ occurredOn: day, description: "Padaria", source: "manual", reviewStatus: "needs_review", accountId, amountMinor: "2000", paymentMethod: "debit", allocations: [{ categoryId: null, amountMinor: "2000" }] }, "local")).value.id;
    assert.equal((await preview({ action: "create", operation })).status, 409, "criaria uma despesa duplicada");
    assert.equal((await preview({ action: "link", transactionId: local })).status, 409, "o vínculo exige que a coleta já tenha sugerido o lançamento");
    await sync();
    assert.deepEqual((await pending())[0].candidates.map((row: { transactionId: string }) => row.transactionId), [local]);

    const stale = await ok(preview({ action: "link", transactionId: local }));
    await service.correctTransaction({ transactionId: local, reason: "Detalhe", metadata: { notes: "Café" } }, "change", { actor: "local-user", source: "manual" });
    assert.equal((await history())[0]!.reviewStatus, "needs_review", "corrigir só as notas não confirma o lançamento");
    assert.deepEqual([(await confirm(stale.previewId)).status, (await pending()).length], [409, 1]);

    const correction = await ok(preview({ action: "correct", operation: { transactionId: local, reason: "Nome do banco", metadata: { description: "Padaria Central" } } }));
    const confirmed = await confirm(correction.previewId);
    assert.deepEqual([confirmed.status, confirmed.body.data], [200, { transactionId: local }], confirmed.text);
    const [row, ...others] = await history();
    assert.deepEqual([others.length, row!.description, row!.notes, row!.reviewStatus, row!.revisions.at(-1)!.source], [0, "Padaria Central", "Café", "confirmed", "import"]);
    assert.deepEqual(await pending(), []);

    // The linked bank movement now protects against typing the same expense again.
    const typed = { ...operation, operation: undefined, description: "Padaria" };
    assert.deepEqual([(await api.post("transactions/expense", typed, { as: "mcp" })).status, (await history()).length], [409, 1]);
    const warned = await api.post("transactions/expense", typed, { key: "separate" });
    assert.equal(warned.body.error.code, "PLUGGY_POSSIBLE_DUPLICATE");
    const separate = await api.post("transactions/expense", typed, { key: "separate", headers: { "x-pluggy-confirm-separate": warned.body.error.details.confirmationToken } });
    assert.deepEqual([separate.status, (await history()).length], [201, 2]);
  });

  test("linking ties the bank movement to the entry already recorded, without a second one", async t => {
    const { api, service, accountId, sync, pending, preview, confirm, history, ok } = await collect(t, { kind: "income", amountMinor: "2000", description: "Salário" });
    const income = { occurredOn: day, description: "Salário", accountId, amountMinor: "2000", categoryId: null };
    const local = (await service.createIncome({ ...income, source: "manual", reviewStatus: "confirmed" }, "local")).value.id;
    await sync();
    const confirmed = await confirm((await ok(preview({ action: "link", transactionId: local }))).previewId);
    assert.deepEqual([confirmed.status, confirmed.body.data], [200, { transactionId: local }], confirmed.text);
    assert.deepEqual([(await pending()).length, (await history()).length, await service.accountBalance(accountId)], [0, 1, 102000n]);
    const repeated = await api.post("transactions/income", income, { as: "mcp" });
    assert.deepEqual([repeated.status, repeated.body.error.code], [409, "PLUGGY_POSSIBLE_DUPLICATE"]);
  });

  test("deferring keeps the item, rejecting removes it, and neither touches the ledger", async t => {
    const { pending, preview, confirm, history, ok } = await collect(t);
    const [before] = await pending();
    assert.equal((await confirm((await ok(preview({ action: "defer" }))).previewId)).status, 200);
    const [deferred] = await pending();
    assert.equal(deferred.version, before.version + 1);
    assert.equal((await preview({ action: "reject" }, before.version)).status, 409);
    assert.equal((await confirm((await ok(preview({ action: "reject" }))).previewId)).status, 200);
    assert.deepEqual([await pending(), await history()], [[], []]);
    assert.equal((await confirm("45b69850-aded-442f-a8b9-0000000000ff")).status, 409);
  });

  test("a tampered or expired preview is refused", async t => {
    const { preview, confirm, history, operation, ok } = await collect(t);
    const { previewId } = await ok(preview({ action: "create", operation }));
    const { rows: [{ payload }] } = await database.pool.query("SELECT payload FROM pluggy_review_previews WHERE id = $1", [previewId]);
    payload.input.decision.operation.description = "Alterado";
    await database.pool.query("UPDATE pluggy_review_previews SET payload = $2 WHERE id = $1", [previewId, payload]);
    assert.equal((await confirm(previewId)).status, 409);
    const expired = await ok(preview({ action: "create", operation }));
    await database.pool.query("UPDATE pluggy_review_previews SET expires_at = now() - interval '1 day' WHERE id = $1", [expired.previewId]);
    assert.equal((await confirm(expired.previewId)).status, 409);
    assert.deepEqual(await history(), []);
  });

  test("the scheduled run happens once a day, and the agent only adds context to what is pending", async t => {
    const { ok, pending } = await collect(t);
    const bearer = (token: string): Send => ({ as: "anonymous", headers: { authorization: `Bearer ${token}` } });
    const run = (requestId: string) => ok(send(scheduledSync, "/", { method: "POST", body: { requestId }, ...bearer(syncToken) }));
    const first = await run("45b69850-aded-442f-a8b9-000000000201");
    assert.equal(first.status, "succeeded");
    assert.deepEqual(await run("45b69850-aded-442f-a8b9-000000000202"), first);
    assert.equal((pluggyClient.listTransactions as unknown as { mock: { callCount(): number } }).mock.callCount(), 2);

    const [item] = await ok(send(agentList, "/", bearer(agentToken)));
    assert.deepEqual([item.accountName, item.amountMinor], ["Conta", "-2000"]);
    const propose = (observationVersion: number, context: string, key = "context") => send(agentPropose, "/", { method: "POST", key, body: { observationId: item.id, observationVersion, context }, ...bearer(agentToken) });
    assert.equal((await propose(item.version, "Café", "")).status, 400);
    assert.deepEqual((await propose(item.version, "Café")).body.data, { observationId: item.id, observationVersion: item.version + 1 });
    assert.equal((await propose(item.version, "Café")).status, 200, "a repetição devolve a mesma proposta");
    assert.equal((await propose(item.version, "Outro")).status, 409);
    assert.equal((await pending())[0].proposalContext, "Café");

    await ok(send(saveSettings, "/", { method: "PATCH", body: { reconciliationEnabled: false } }));
    assert.deepEqual(await ok(send(agentList, "/", bearer(agentToken))), []);
    assert.equal((await propose(item.version + 1, "Pausado")).status, 409);
    assert.deepEqual(await ok(send(listReview, "/")), { observations: [], enabled: false });
    assert.equal((await run("45b69850-aded-442f-a8b9-000000000203")).status, "paused");
  });
});
