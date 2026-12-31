import assert from "node:assert/strict";
import test, { after, before, beforeEach, describe, type TestContext } from "node:test";
import { send, session, setForTest, openApi, type Send } from "../test-api";
import { createFinanceRepository, createPluggyManualGuard, createPluggyRepository, type FinanceScope } from "@finance/db";
import { createTestSchema, testDatabaseUrl } from "@finance/db/testing";
import { FinanceService } from "@finance/domain";
import { PATCH as saveSettings, GET as readSettings } from "../../app/api/integrations/pluggy/settings/route";
import { DELETE as removeConnection, GET as readConnections, PATCH as saveLinks, POST as addConnection, PUT as replaceConnection } from "../../app/api/integrations/pluggy/connections/route";
import { GET as listReview, POST as confirmReview } from "../../app/api/integrations/pluggy/review/route";
import { POST as previewReview } from "../../app/api/integrations/pluggy/review/preview/route";
import { POST as scheduledSync } from "../../app/api/v1/pluggy/sync/route";
import { POST as manualSync } from "../../app/api/integrations/pluggy/sync/route";
import { POST as webhook } from "../../app/api/webhooks/pluggy/route";
import { GET as agentList, POST as agentPropose } from "../../app/api/v1/pluggy/agent/route";
import { financeRevision } from "../finance-events";
import { testAccess } from "../test-runtime";
import { pluggyClient, type PluggyTransaction, type PluggyTransactionFilter } from "./client";

const clientId = "45b69850-aded-442f-a8b9-0000000000aa", itemId = "45b69850-aded-442f-a8b9-000000000001", externalAccountId = "45b69850-aded-442f-a8b9-00000000000b";
const syncToken = "s".repeat(48), agentToken = "p".repeat(48), day = "2026-12-04";

describe("Pluggy review through the routes, on PostgreSQL", { skip: !testDatabaseUrl }, () => {
  let database: Awaited<ReturnType<typeof createTestSchema>>;
  let scope: FinanceScope;
  before(async () => {
    database = await createTestSchema();
    const { rows: [space] } = await database.pool.query("SELECT id FROM financial_spaces");
    scope = { spaceId: space.id, actor: "maintenance" };
  });
  after(() => database.close());
  beforeEach(async () => {
    await database.pool.query("TRUNCATE auth_users, accounts, transactions, idempotency_claims CASCADE");
    await database.pool.query("INSERT INTO auth_users (id, username, password_hash) VALUES ($1, 'owner', 'unused')", [session.userId]);
  });

  /** Connects a bank account whose statement holds one purchase, and collects it. Only the provider is simulated. */
  async function collect(t: TestContext, change: Partial<PluggyTransaction> = {}, card = false) {
    t.mock.timers.enable({ apis: ["Date"], now: new Date(`${day}T15:00:00Z`) });
    const service = new FinanceService(createFinanceRepository(database.db, scope));
    const api = openApi(t, { service, pluggyRepository: createPluggyRepository(database.db, scope), pluggyManualGuard: createPluggyManualGuard(database.db, scope) });
    setForTest(t, process.env, { PLUGGY_ENCRYPTION_KEY: Buffer.alloc(32, 1).toString("base64url"), PLUGGY_ENCRYPTION_KEY_VERSION: "1", PLUGGY_SYNC_TOKEN: syncToken, PLUGGY_AGENT_API_TOKEN: agentToken });
    const transaction: PluggyTransaction = {
      id: "45b69850-aded-442f-a8b9-000000000016", externalAccountId, bookedOn: day, occurredOn: day, occurredAt: null, description: "Padaria", amountMinor: "-2000", kind: "expense", status: "posted",
      providerId: null, createdAt: `${day}T12:00:00.000Z`, updatedAt: `${day}T12:00:00.000Z`, category: null, merchantName: null, paymentMethod: null, billId: null, ...change,
    };
    t.mock.method(pluggyClient, "validateCredentials", async () => undefined);
    t.mock.method(pluggyClient, "getItem", async () => ({ id: itemId, status: bank.status, partial: false, consentExpiresAt: null, lastCollectedAt: `${day}T12:00:00.000Z` }));
    t.mock.method(pluggyClient, "listAccounts", async () => [{ externalAccountId: bank.externalAccountId, name: "Conta corrente", type: card ? "credit_card" : "bank", currency: "BRL", balanceMinor: "1000", collectedAt: null }]);
    // The provider: what the bank reports now, filtered the way the API does.
    const bank = { externalAccountId, transactions: [transaction], status: "active" as "active" | "attention", rejected: [] as Array<{ id: string; bookedOn: string | null; description: string | null }> };
    t.mock.method(pluggyClient, "listTransactions", async (_credentials: unknown, _account: unknown, filter: PluggyTransactionFilter) => ({
      rejected: bank.rejected, transactions: bank.transactions.filter(row => "ids" in filter ? filter.ids.includes(row.id)
        : "from" in filter ? row.bookedOn! >= filter.from && row.bookedOn! <= filter.to : row.createdAt >= filter.createdAtFrom),
    }));
    const accountId = await service.createAccount({ name: "Conta", type: card ? "credit_card" : "checking", currency: "BRL", openingBalanceMinor: card ? 0n : 100000n, openingDate: "2026-01-01", institutionId: null,
      ...(card && { cardSettings: { creditLimitMinor: null, closingDay: 20, dueDay: 28, billingTimezone: "America/Sao_Paulo", billingMode: "manual" as const } }) }, "bank");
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
    const travel = (date: string) => t.mock.timers.setTime(Date.parse(`${date}T15:00:00Z`));
    return { bank, travel, api, service, accountId, connectionId, transaction, collected, ok, sync, pending, preview, confirm, history, operation };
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
    const revision = financeRevision(testAccess.spaceId), results = await Promise.all([confirm(previewId), confirm(previewId)]);
    assert.deepEqual(results.map(row => row.status), [200, 200], results.map(row => row.text).join());
    assert.notEqual(financeRevision(testAccess.spaceId), revision);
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

  test("deferring hides the item for a week unless the bank changes it, rejecting removes it, and neither touches the ledger", async t => {
    const { bank, transaction, sync, pending, preview, confirm, history, ok } = await collect(t);
    const [before] = await pending();
    assert.equal((await confirm((await ok(preview({ action: "defer" }))).previewId)).status, 200);
    assert.equal((await sync()).pending, 0);
    assert.deepEqual(await pending(), []);
    const again = await send(previewReview, "/", { method: "POST", body: { observationId: before.id, observationVersion: before.version + 1, decision: { action: "defer" } } });
    assert.equal(again.status, 409);
    await database.pool.query("UPDATE pluggy_observations SET deferred_until = now() - interval '1 second'");
    const [deferred] = await pending();
    assert.equal(deferred.version, before.version + 1);
    assert.equal((await preview({ action: "reject" }, before.version)).status, 409);
    assert.equal((await confirm((await ok(preview({ action: "defer" }))).previewId)).status, 200);
    bank.transactions = [{ ...transaction, amountMinor: "-2100" }];
    await sync();
    assert.equal((await pending()).length, 1, "outro valor é outra pergunta");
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
    assert.equal((pluggyClient.listTransactions as unknown as { mock: { callCount(): number } }).mock.callCount(), 3);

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

  const txId = (suffix: string) => `45b69850-aded-442f-a8b9-${suffix.padStart(12, "0")}`;
  const rows = async () => (await database.pool.query("SELECT external_transaction_id AS id, state, removed_at IS NOT NULL AS removed, linked_transaction_id AS linked FROM pluggy_observations ORDER BY external_transaction_id")).rows as Array<{ id: string; state: string; removed: boolean; linked: string | null }>;

  test("several movements are stored once, and a second identical purchase can be recorded", async t => {
    const { bank, transaction, sync, pending, preview, confirm, history, operation, ok } = await collect(t);
    bank.transactions = [transaction, { ...transaction, id: txId("a1") }, { ...transaction, id: txId("a2"), description: "Mercado", amountMinor: "-3000" }];
    assert.equal((await sync()).status, "succeeded");
    await sync();
    assert.equal((await rows()).length, 3);

    const first = (await pending()).filter((row: { description: string }) => row.description === "Padaria");
    const decide = (row: { id: string; version: number }, decision: object) => send(previewReview, "/", { method: "POST", body: { observationId: row.id, observationVersion: row.version, decision } });
    assert.equal(first.length, 2);
    await ok(confirm((await ok(decide(first[0], { action: "create", operation }))).previewId));
    await ok(confirm((await ok(decide(first[1], { action: "create", operation }))).previewId));
    assert.equal((await history()).length, 2, "o primeiro lançamento já responde pela outra compra");
    await sync();
    assert.deepEqual((await pending()).map((row: { description: string }) => row.description), ["Mercado"]);
    assert.equal((await preview({ action: "create", operation })).status, 422);
  });

  test("a similar entry blocks a second one unless the user says it is another movement", async t => {
    const { service, accountId, sync, pending, preview, confirm, history, operation, ok } = await collect(t);
    await service.createExpense({ occurredOn: "2026-12-03", description: "Farmácia", source: "manual", reviewStatus: "confirmed", accountId, amountMinor: "2000", paymentMethod: "debit", allocations: [{ categoryId: null, amountMinor: "2000" }] }, "local");
    await sync();
    assert.equal((await pending())[0].candidates.length, 1);
    assert.equal((await preview({ action: "create", operation })).status, 409);
    const separate = await ok(preview({ action: "create", separateFrom: (await pending())[0].candidates.map((row: { transactionId: string }) => row.transactionId), operation }));
    assert.equal((await confirm(separate.previewId)).status, 200);
    assert.deepEqual([(await history()).length, (await pending()).length], [2, 0]);
  });

  test("a card purchase keeps its decision when the bill closes under another ID", async t => {
    const { bank, transaction, travel, sync, pending, preview, confirm, history, operation, ok } = await collect(t, { status: "open_bill", providerId: "bank-1" });
    await ok(confirm((await ok(preview({ action: "create", operation }))).previewId));
    travel("2026-12-20");
    bank.transactions = [{ ...transaction, id: txId("b1"), status: "posted", billId: txId("b9"), bookedOn: "2026-12-18", createdAt: "2026-12-20T12:00:00.000Z" }];
    await sync();
    const linked = (await history())[0]!.id;
    assert.deepEqual([await pending(), await rows()], [[], [{ id: txId("b1"), state: "resolved", removed: false, linked }]]);
    assert.equal((await history()).length, 1);
  });

  test("a withdrawn movement leaves the queue, and one with an entry is asked about once", async t => {
    const { bank, transaction, travel, sync, pending, preview, confirm, history, operation, ok } = await collect(t);
    const other = { ...transaction, id: txId("c1"), description: "Mercado", amountMinor: "-3000" }, kept = { ...transaction, id: txId("c2"), description: "Livraria", amountMinor: "-4000" };
    await ok(confirm((await ok(preview({ action: "create", operation }))).previewId));
    bank.transactions = [transaction, other, kept];
    await sync();
    assert.equal((await pending()).length, 2);
    bank.transactions = [kept];
    await sync();
    assert.deepEqual((await pending()).map((row: { description: string }) => row.description), ["Livraria"], "a compra lançada ainda pode voltar com outro ID");
    travel("2026-12-08");
    await sync();
    const asked = (await pending()).find((row: { removedAt: string | null }) => row.removedAt);
    assert.deepEqual([asked.description, asked.state, asked.linkedTransactionId], ["Padaria", "divergence", (await history())[0]!.id]);
    const keep = await ok(send(previewReview, "/", { method: "POST", body: { observationId: asked.id, observationVersion: asked.version, decision: { action: "reject" } } }));
    await ok(confirm(keep.previewId));
    travel("2026-12-12");
    await sync();
    assert.deepEqual([(await pending()).length, (await history()).length], [1, 1]);
    // An empty answer means the consent ended, not that everything was withdrawn.
    bank.transactions = [];
    assert.equal((await sync()).status, "failed");
    assert.equal((await rows()).find(row => row.id === kept.id)!.removed, false);
  });

  test("a new amount asks again, other details do not, and a reversed entry returns the movement to the queue", async t => {
    const { bank, transaction, service, sync, pending, preview, confirm, history, operation, ok } = await collect(t);
    await ok(confirm((await ok(preview({ action: "create", operation }))).previewId));
    bank.transactions = [{ ...transaction, merchantName: "Padaria Ltda", description: "PADARIA LTDA", billId: txId("d9") }];
    await sync();
    assert.deepEqual(await pending(), []);
    bank.transactions = [{ ...transaction, amountMinor: "-2100" }];
    await sync();
    const [changed] = await pending();
    assert.deepEqual([changed.state, changed.linkedTransactionId], ["divergence", (await history())[0]!.id]);
    bank.transactions = [transaction];
    await sync();
    assert.deepEqual(await pending(), [], "o valor voltou a conferir");
    await service.reverseTransaction({ transactionId: (await history())[0]!.id, occurredOn: day, reason: "Engano" }, "reverse", { actor: "local-user", source: "manual" });
    await sync();
    assert.deepEqual((await pending()).map((row: { state: string; linkedTransactionId: string | null }) => [row.state, row.linkedTransactionId]), [["missing_local", null]]);
  });

  test("future installments wait for their day, and moving to the Passport application keeps every decision", async t => {
    const { bank, transaction, travel, connectionId, accountId, sync, pending, preview, confirm, history, operation, ok } = await collect(t);
    const scheduled = { ...transaction, id: txId("e1"), description: "Aluguel", amountMinor: "-9000", bookedOn: "2026-12-20", occurredOn: "2026-12-20" };
    bank.transactions = [transaction, scheduled];
    await sync();
    assert.equal((await rows()).length, 1);
    await ok(confirm((await ok(preview({ action: "create", operation }))).previewId));
    travel("2026-12-10");
    await sync();
    travel("2026-12-20");
    await sync();
    assert.deepEqual((await pending()).map((row: { description: string }) => row.description), ["Aluguel"]);

    // Another application: new item, account and movement IDs.
    const link = { connectionId, externalAccountId: txId("f0"), accountId };
    await ok(send(saveSettings, "/", { method: "PATCH", body: { clientId: txId("ff"), clientSecret: "passport-secret" } }));
    assert.deepEqual(await ok(send(listReview, "/")), { observations: [], enabled: false }, "a revisão espera as novas conexões");
    await ok(send(saveSettings, "/", { method: "PATCH", body: { reconciliationEnabled: true } }));
    assert.deepEqual([await pending(), (await rows()).length], [[], 2], "reativar cedo não traz as pendências da aplicação antiga");
    await ok(send(replaceConnection, "/", { method: "PUT", body: { connectionId, itemId: txId("f2") } }));
    bank.externalAccountId = link.externalAccountId;
    bank.transactions = [{ ...transaction, id: txId("f3") }, { ...scheduled, id: txId("f4") }];
    await ok(send(saveLinks, "/", { method: "PATCH", body: link }));
    await ok(send(saveSettings, "/", { method: "PATCH", body: { reconciliationEnabled: true } }));
    assert.equal((await sync()).status, "succeeded");
    assert.deepEqual((await pending()).map((row: { description: string }) => row.description), ["Aluguel"]);
    assert.deepEqual([(await rows()).map(row => row.id), (await history()).length], [[txId("f3"), txId("f4")], 1]);

    await ok(send(removeConnection, "/", { method: "DELETE", body: { connectionId } }));
    assert.deepEqual([await ok(send(readConnections, "/")), await pending(), (await rows()).length], [[], [], 2]);
    await ok(send(addConnection, "/", { method: "POST", body: { itemId: txId("f2"), name: "Banco" } }));
    assert.deepEqual((await ok(send(readConnections, "/"))).map((row: { id: string }) => row.id), [connectionId]);
  });

  test("a new ID seen during an incomplete collection waits, and keeps the same entry once it completes", async t => {
    const { bank, transaction, sync, pending, preview, confirm, history, operation, ok } = await collect(t, { providerId: "bank-1" });
    await ok(confirm((await ok(preview({ action: "create", operation }))).previewId));
    Object.assign(bank, { status: "attention", transactions: [{ ...transaction, id: txId("b1") }] });
    assert.equal((await sync()).status, "partial");
    assert.deepEqual([(await rows()).map(row => row.id), await pending()], [[transaction.id], []]);
    bank.status = "active";
    await sync();
    assert.deepEqual([(await rows()).map(row => [row.id, row.state]), await pending(), (await history()).length], [[[txId("b1"), "resolved"]], [], 1]);
  });

  test("a purchase republished with another date is offered the entry it already has", async t => {
    const { bank, transaction, travel, sync, pending, preview, confirm, history, operation, ok } = await collect(t);
    await ok(confirm((await ok(preview({ action: "create", operation }))).previewId));
    const [{ id: entry }] = (await history()) as unknown as [{ id: string }];
    travel("2026-12-15");
    bank.transactions = [{ ...transaction, id: txId("b1"), bookedOn: "2026-12-14", occurredOn: "2026-12-14" }];
    await sync();
    const [moved] = await pending();
    assert.deepEqual([moved.state, moved.candidates.map((row: { transactionId: string }) => row.transactionId)], ["possible_duplicate", [entry]]);
    assert.equal((await preview({ action: "create", operation: { ...operation, occurredOn: "2026-12-14" } })).status, 409);
    await ok(confirm((await ok(preview({ action: "link", transactionId: entry }))).previewId));
    assert.deepEqual([await pending(), (await history()).length], [[], 1]);
    // Both exist after all: the first one is asked about again instead of staying hidden.
    bank.transactions.push(transaction);
    await sync();
    assert.deepEqual((await pending()).map((row: { externalTransactionId: string; candidates: unknown[] }) => [row.externalTransactionId, row.candidates.length]), [[transaction.id, 0]]);
  });

  test("a movement moved to the future or no longer readable cannot be recorded with its old data", async t => {
    const { bank, transaction, sync, pending, preview, confirm, history, operation, ok } = await collect(t);
    const before = await ok(preview({ action: "create", operation }));
    Object.assign(bank, { transactions: [], rejected: [{ id: transaction.id, bookedOn: day, description: "Padaria" }] });
    assert.equal((await sync()).status, "succeeded");
    assert.equal((await confirm(before.previewId)).status, 409);
    assert.deepEqual([(await pending())[0].status, (await preview({ action: "create", operation })).status], ["unknown", 422]);
    Object.assign(bank, { transactions: [{ ...transaction, bookedOn: "2026-12-28", occurredOn: "2026-12-28" }], rejected: [] });
    assert.equal((await sync()).status, "succeeded");
    assert.deepEqual([(await pending())[0].status, (await preview({ action: "create", operation })).status, (await history()).length], ["pending", 422, 0]);
  });

  test("linking the bank account to another Marvin account asks about the entry left in the first one", async t => {
    const { service, connectionId, sync, pending, preview, confirm, history, operation, ok } = await collect(t);
    await ok(confirm((await ok(preview({ action: "create", operation }))).previewId));
    const entry = (await history())[0]!.id;
    const other = await service.createAccount({ name: "Outra", type: "checking", currency: "BRL", openingBalanceMinor: 0n, openingDate: "2026-01-01", institutionId: null }, "other");
    await ok(send(saveLinks, "/", { method: "PATCH", body: { connectionId, externalAccountId, accountId: other } }));
    await sync();
    assert.deepEqual((await pending()).map((row: { state: string; accountId: string; linkedTransactionId: string }) => [row.state, row.accountId, row.linkedTransactionId]), [["divergence", other, entry]]);
    assert.equal((await preview({ action: "create", operation: { ...operation, accountId: other } })).status, 409);
    await service.reverseTransaction({ transactionId: entry, occurredOn: day, reason: "Conta errada" }, "reverse", { actor: "local-user", source: "manual" });
    await sync();
    assert.equal((await preview({ action: "create", operation: { ...operation, accountId: other } })).status, 200);
  });

  test("a changed amount followed by a withdrawal is a single question", async t => {
    const { bank, transaction, travel, sync, pending, preview, confirm, operation, ok } = await collect(t);
    const kept = { ...transaction, id: txId("c2"), description: "Livraria", amountMinor: "-4000" };
    await ok(confirm((await ok(preview({ action: "create", operation }))).previewId));
    const waiting = async () => (await pending()).filter((row: { description: string }) => row.description === "Padaria");
    bank.transactions = [{ ...transaction, amountMinor: "-2100" }, kept];
    await sync();
    assert.equal((await waiting()).length, 1);
    bank.transactions = [kept];
    await sync();
    assert.deepEqual(await waiting(), []);
    travel("2026-12-08");
    await sync();
    const [asked] = await waiting();
    const close = await ok(send(previewReview, "/", { method: "POST", body: { observationId: asked.id, observationVersion: asked.version, decision: { action: "reject" } } }));
    await ok(confirm(close.previewId));
    travel("2026-12-12");
    await sync();
    assert.deepEqual(await waiting(), []);
  });

  test("a card entry with another amount is refunded once and the purchase is recorded with the bank amount", async t => {
    const { bank, transaction, accountId, service, sync, pending, preview, confirm, history, ok } = await collect(t, { status: "open_bill", kind: "credit_purchase" }, true);
    const purchase = (amount: string) => ({ operation: "credit_purchase", cardAccountId: accountId, occurredOn: day, totalAmountMinor: amount, installmentCount: 1, description: "Padaria", allocations: [{ categoryId: null, amountMinor: amount }] });
    await ok(confirm((await ok(preview({ action: "create", operation: purchase("2000") }))).previewId));
    const [{ id: entry }] = (await history()) as unknown as [{ id: string }];
    bank.transactions = [{ ...transaction, amountMinor: "-2100" }];
    await sync();
    assert.deepEqual((await pending()).map((row: { state: string; linkedTransactionId: string }) => [row.state, row.linkedTransactionId]), [["divergence", entry]]);
    assert.equal((await preview({ action: "refund", transactionId: txId("99") })).status, 409);

    const refund = await ok(preview({ action: "refund", transactionId: entry }));
    assert.deepEqual([refund.impact.entries, await service.accountBalance(accountId)], [[{ accountId, amountMinor: "2000" }], -2000n], "a prévia não grava");
    const answers = await Promise.all([confirm(refund.previewId), confirm(refund.previewId)]);
    assert.deepEqual(answers.map(row => row.status), [200, 200]);
    assert.deepEqual([await service.accountBalance(accountId), (await history()).length], [0n, 2]);
    const [released] = await pending();
    assert.deepEqual([released.linkedTransactionId, released.state], [null, "unmatched"]);
    await ok(confirm((await ok(preview({ action: "create", operation: purchase("2100") }))).previewId));
    await sync();
    assert.deepEqual([await pending(), await service.accountBalance(accountId)], [[], -2100n]);
    // The refunded entry is not offered again, even if another purchase has its amount.
    bank.transactions.push({ ...transaction, id: txId("a3") });
    await sync();
    assert.deepEqual((await pending()).map((row: { candidates: unknown[] }) => row.candidates.filter(candidate => (candidate as { transactionId: string }).transactionId === entry).length), [0]);
    assert.equal((await preview({ action: "create", operation: purchase("2000") })).status, 200);
  });

  test("a card entry the bank withdrew is refunded and closed, and one that matches cannot be refunded here", async t => {
    const { bank, transaction, travel, accountId, service, sync, pending, preview, confirm, history, ok } = await collect(t, { kind: "credit_purchase" }, true);
    const kept = { ...transaction, id: txId("c2"), description: "Livraria", amountMinor: "-4000" };
    const operation = { operation: "credit_purchase", cardAccountId: accountId, occurredOn: day, totalAmountMinor: "2000", installmentCount: 1, description: "Padaria", allocations: [{ categoryId: null, amountMinor: "2000" }] };
    await ok(confirm((await ok(preview({ action: "create", operation }))).previewId));
    const [{ id: entry }] = (await history()) as unknown as [{ id: string }];
    bank.transactions = [kept];
    await sync();
    travel("2026-12-08");
    await sync();
    const asked = (await pending()).find((row: { removedAt: string | null }) => row.removedAt);
    const decide = (decision: object) => send(previewReview, "/", { method: "POST", body: { observationId: asked.id, observationVersion: asked.version, decision } });
    await ok(confirm((await ok(decide({ action: "refund", transactionId: entry }))).previewId));
    assert.deepEqual([(await pending()).map((row: { description: string }) => row.description), await service.accountBalance(accountId)], [["Livraria"], 0n]);
    travel("2026-12-12");
    await sync();
    assert.equal((await pending()).length, 1, "a pergunta não volta");
    bank.rejected = [{ id: transaction.id, bookedOn: day, description: "Padaria" }];
    await sync();
    assert.deepEqual((await ok(send(readConnections, "/")))[0].accounts[0].unreadable, bank.rejected, "voltou ilegível e fica visível");
    Object.assign(bank, { transactions: [transaction, kept], rejected: [] });
    await sync();
    const returned = (await pending()).find((row: { description: string }) => row.description === "Padaria");
    assert.deepEqual([returned?.linkedTransactionId, returned?.candidates.length], [null, 0], "a compra voltou e não tem mais lançamento");
  });

  test("an unreadable movement is shown with its account, and no withdrawal is asked while it may be the replacement", async t => {
    const { bank, transaction, travel, sync, pending, preview, confirm, operation, ok } = await collect(t);
    const kept = { ...transaction, id: txId("c2"), description: "Livraria", amountMinor: "-4000" };
    await ok(confirm((await ok(preview({ action: "create", operation }))).previewId));
    const odd = { id: txId("d1"), bookedOn: day, description: "Padaria" };
    Object.assign(bank, { transactions: [kept], rejected: [odd] });
    assert.equal((await sync()).status, "succeeded");
    assert.deepEqual((await ok(send(readConnections, "/")))[0].accounts[0].unreadable, [odd]);
    travel("2026-12-08");
    await sync();
    assert.deepEqual((await pending()).map((row: { description: string }) => row.description), ["Livraria"]);
    bank.rejected = [];
    await sync();
    assert.equal((await pending()).length, 2);
    // A replacement that shows up unreadable takes the question back, with its preview.
    const asked = (await pending()).find((row: { removedAt: string | null }) => row.removedAt);
    const open = await ok(send(previewReview, "/", { method: "POST", body: { observationId: asked.id, observationVersion: asked.version, decision: { action: "reject" } } }));
    bank.rejected = [odd];
    await sync();
    assert.deepEqual([(await pending()).length, (await confirm(open.previewId)).status], [1, 409]);
    // The withdrawn movement itself coming back unreadable does not open the question again.
    bank.rejected = [odd, { ...odd, id: transaction.id }];
    await sync();
    assert.deepEqual([(await pending()).length, (await ok(send(readConnections, "/")))[0].accounts[0].unreadable.length], [1, 2]);
    bank.rejected = [];
    await sync();
    assert.deepEqual([(await pending()).length, (await ok(send(readConnections, "/")))[0].accounts[0].unreadable], [2, []]);
  });

  test("accounts with a transfer reviewed on both sides can be swapped without stopping the collection", async t => {
    const { service, accountId, connectionId, transaction, sync, pending, confirm, ok } = await collect(t, { kind: "transfer", description: "Transferência" });
    const second = txId("b0"), other = await service.createAccount({ name: "Outra", type: "savings", currency: "BRL", openingBalanceMinor: 0n, openingDate: "2026-01-01", institutionId: null }, "other");
    const transfer = (await service.createTransfer({ occurredOn: day, description: "Transferência", source: "manual", reviewStatus: "confirmed", fromAccountId: accountId, toAccountId: other, amountMinor: "2000" }, "transfer")).value.id;
    const account = { name: "Conta", type: "bank" as const, currency: "BRL" as const, balanceMinor: null, collectedAt: null };
    t.mock.method(pluggyClient, "listAccounts", async () => [{ ...account, externalAccountId }, { ...account, externalAccountId: second }]);
    t.mock.method(pluggyClient, "listTransactions", async (_credentials: unknown, { externalAccountId: read }: { externalAccountId: string }) => ({
      rejected: [], transactions: [read === second ? { ...transaction, id: txId("a7"), externalAccountId: second, amountMinor: "2000" } : transaction],
    }));
    const link = (body: object) => ok(send(saveLinks, "/", { method: "PATCH", body }));
    await link([{ connectionId, externalAccountId: second, accountId: other }]);
    await sync();
    for (const row of await pending()) {
      const { previewId } = await ok(send(previewReview, "/", { method: "POST", body: { observationId: row.id, observationVersion: row.version, decision: { action: "link", transactionId: transfer } } }));
      await ok(confirm(previewId));
    }
    assert.deepEqual((await rows()).map(row => [row.state, row.linked]), [["resolved", transfer], ["resolved", transfer]]);
    await link([{ connectionId, externalAccountId, accountId: other }, { connectionId, externalAccountId: second, accountId }]);
    assert.equal((await sync()).status, "succeeded");
    assert.equal((await sync()).status, "succeeded");
    assert.deepEqual((await pending()).map((row: { state: string; linkedTransactionId: string }) => [row.state, row.linkedTransactionId]), [["divergence", transfer], ["divergence", transfer]]);
  });

  test("a movement of another bank with the same institution ID is reviewed, not taken as decided", async t => {
    const { bank, transaction, connectionId, accountId, sync, pending, preview, confirm, operation, ok } = await collect(t, { providerId: "7" });
    await ok(confirm((await ok(preview({ action: "create", operation }))).previewId));
    await ok(send(replaceConnection, "/", { method: "PUT", body: { connectionId, itemId: txId("f2") } }));
    bank.externalAccountId = txId("f0");
    bank.transactions = [{ ...transaction, id: txId("f3"), bookedOn: "2026-12-02", occurredOn: "2026-12-02", description: "Farmácia" }];
    await ok(send(saveLinks, "/", { method: "PATCH", body: { connectionId, externalAccountId: txId("f0"), accountId } }));
    await sync();
    assert.deepEqual((await pending()).map((row: { description: string; linkedTransactionId: string | null }) => [row.description, row.linkedTransactionId]), [["Farmácia", null]]);
  });

  test("the agent never receives a document, even from an older row", async t => {
    const { ok } = await collect(t, { description: "PIX CPF12345678901" });
    const read = async () => (await ok(send(agentList, "/", { as: "anonymous", headers: { authorization: `Bearer ${agentToken}` } })))[0].description;
    assert.equal(await read(), "PIX CPF[documento]");
    await database.pool.query("UPDATE pluggy_observations SET description = 'PIX CPF12345678901'");
    assert.equal(await read(), "PIX CPF[documento]");
  });

  for (const withdrawn of [false, true]) test(withdrawn ? "a refunded entry leaves the movements of every account, even one that returns later"
    : "an entry that answers another movement is released from a remapped one without a refund", async t => {
    const { transaction, accountId, connectionId, service, sync, pending, preview, confirm, history, ok } = await collect(t, { kind: "credit_purchase" }, true);
    const cardSettings = { creditLimitMinor: null, closingDay: 20, dueDay: 28, billingTimezone: "America/Sao_Paulo", billingMode: "manual" as const };
    const other = await service.createAccount({ name: "Outro", type: "credit_card", currency: "BRL", openingBalanceMinor: 0n, openingDate: "2026-01-01", institutionId: null, cardSettings }, "other");
    await ok(confirm((await ok(preview({ action: "create", operation: { operation: "credit_purchase", cardAccountId: accountId, occurredOn: day, totalAmountMinor: "2000", installmentCount: 1, description: "Padaria", allocations: [{ categoryId: null, amountMinor: "2000" }] } }))).previewId));
    const [{ id: entry }] = (await history()) as unknown as [{ id: string }];
    const second = txId("b0"), account = { name: "Cartão", type: "credit_card" as const, currency: "BRL" as const, balanceMinor: null, collectedAt: null };
    t.mock.method(pluggyClient, "listAccounts", async () => [{ ...account, externalAccountId }, { ...account, externalAccountId: second }]);
    t.mock.method(pluggyClient, "listTransactions", async (_credentials: unknown, { externalAccountId: read }: { externalAccountId: string }) => ({
      rejected: [], transactions: read !== second ? [transaction] : [{ ...transaction, id: txId("a8"), externalAccountId: second, amountMinor: "-4000", description: "Livraria" },
        ...(gone ? [] : [{ ...transaction, id: txId("a7"), externalAccountId: second }])],
    }));
    let gone = false;
    await ok(send(saveLinks, "/", { method: "PATCH", body: [{ connectionId, externalAccountId, accountId: other }, { connectionId, externalAccountId: second, accountId }] }));
    await sync();
    const decide = async (accountOf: string, decision: object) => {
      const row = (await pending()).find((item: { accountId: string; description: string }) => item.accountId === accountOf && item.description === "Padaria");
      return ok(send(previewReview, "/", { method: "POST", body: { observationId: row.id, observationVersion: row.version, decision } }));
    };
    const early = await decide(other, { action: "refund", transactionId: entry });
    assert.equal(early.impact.entries[0].amountMinor, "2000");
    await ok(confirm((await decide(accountId, { action: "link", transactionId: entry })).previewId));
    assert.equal((await confirm(early.previewId)).status, 409, "o lançamento passou a responder por outra compra");
    gone = withdrawn;
    await sync();
    const release = await decide(other, { action: "refund", transactionId: entry });
    assert.equal(release.impact === null, !withdrawn);
    await ok(confirm(release.previewId));
    const open = async () => (await pending()).filter((row: { description: string }) => row.description === "Padaria")
      .map((row: { accountId: string; linkedTransactionId: string | null }) => [row.accountId, row.linkedTransactionId]).sort();
    assert.deepEqual([await service.accountBalance(accountId), await open()], [withdrawn ? 0n : -2000n, [[other, null]]]);
    gone = false;
    await sync();
    assert.deepEqual(await open(), (withdrawn ? [[accountId, null], [other, null]] : [[other, null]]).sort());
  });

  test("a purchase refunded elsewhere is never refunded again, and can be dismissed", async t => {
    const { bank, transaction, accountId, service, sync, pending, preview, confirm, history, ok } = await collect(t, { kind: "credit_purchase" }, true);
    const purchase = { operation: "credit_purchase", cardAccountId: accountId, occurredOn: day, totalAmountMinor: "2000", installmentCount: 1, description: "Padaria", allocations: [{ categoryId: null, amountMinor: "2000" }] };
    await ok(confirm((await ok(preview({ action: "create", operation: purchase }))).previewId));
    const [{ id: entry }] = (await history()) as unknown as [{ id: string }];
    const refund = (amountMinor: string) => service.createRefund({ originalTransactionId: entry, accountId, amountMinor, occurredOn: day, description: "Estorno", source: "manual", reviewStatus: "confirmed" }, `refund-${amountMinor}`);
    bank.transactions = [{ ...transaction, amountMinor: "-2100" }];
    await sync();
    const early = await ok(preview({ action: "refund", transactionId: entry }));
    for (const [amount, balance] of [["500", -1500n], ["1500", 0n]] as const) {
      await refund(amount);
      assert.equal((await confirm(early.previewId)).status >= 400, true);
      assert.match(JSON.stringify((await preview({ action: "refund", transactionId: entry })).body), /já tem um estorno/);
      assert.equal(await service.accountBalance(accountId), balance);
    }
    await ok(confirm((await ok(preview({ action: "reject" }))).previewId));
    await sync();
    assert.deepEqual([await pending(), await service.accountBalance(accountId)], [[], 0n]);
  });

  test("a postponed movement that becomes unreadable is shown with its account", async t => {
    const { bank, transaction, sync, pending, preview, confirm, ok } = await collect(t);
    await ok(confirm((await ok(preview({ action: "defer" }))).previewId));
    Object.assign(bank, { transactions: [{ ...transaction, id: txId("c2"), description: "Livraria", amountMinor: "-4000" }], rejected: [{ id: transaction.id, bookedOn: day, description: "Padaria" }] });
    await sync();
    assert.deepEqual([(await pending()).map((row: { description: string }) => row.description), (await ok(send(readConnections, "/")))[0].accounts[0].unreadable], [["Livraria"], bank.rejected]);
  });

  test("a notice collects what changed, besides the daily run", async t => {
    const { bank, transaction, ok, pending } = await collect(t);
    const token = "a1".repeat(32);
    setForTest(t, globalThis, { marvinPluggyNotices: undefined });
    setForTest(t, process.env, { PLUGGY_WEBHOOK_TOKEN: token });
    bank.transactions = [transaction, { ...transaction, id: "45b69850-aded-442f-a8b9-000000000017", description: "Livraria", amountMinor: "-4000" }];
    const { status } = await send(webhook, `/?token=${token}`, { method: "POST", as: "anonymous", body: { event: "item/updated", itemId, clientId } });
    assert.equal(status, 200);
    const finished = async () => (await database.pool.query("SELECT request_id FROM pluggy_runs WHERE status = 'succeeded'")).rows.length;
    for (let attempt = 0; attempt < 200 && await finished() < 2; attempt++) await new Promise(resolve => setTimeout(resolve, 10));
    assert.deepEqual([await finished(), (await pending()).length], [2, 2]);
    bank.transactions = [...bank.transactions, { ...transaction, id: "45b69850-aded-442f-a8b9-000000000018", description: "Mercado", amountMinor: "-5000" }];
    const daily = await ok(send(scheduledSync, "/", { method: "POST", as: "anonymous", body: { requestId: "45b69850-aded-442f-a8b9-0000000000d1" }, headers: { authorization: `Bearer ${syncToken}` } }));
    assert.deepEqual([daily.status, daily.pending], ["succeeded", 3], "o aviso não gasta a conferência diária");
  });
});
