import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { apiToken, openApi, send, session, setForTest, type Send } from "../test-api";
import * as connections from "../../app/api/integrations/pluggy/connections/route";
import * as dashboard from "../../app/api/integrations/pluggy/dashboard/route";
import * as preview from "../../app/api/integrations/pluggy/review/preview/route";
import * as review from "../../app/api/integrations/pluggy/review/route";
import * as settings from "../../app/api/integrations/pluggy/settings/route";
import * as webSync from "../../app/api/integrations/pluggy/sync/route";
import * as agent from "../../app/api/v1/pluggy/agent/route";
import * as cronSync from "../../app/api/v1/pluggy/sync/route";
import { pluggyBearerIsValid } from "./auth";
import { pluggyClient, PluggyClientError } from "./client";
import { decryptPluggySecret, encryptPluggySecret } from "./secret";

const id = (suffix: string) => `45b69850-aded-442f-a8b9-${suffix.padStart(12, "0")}`;
const clientId = id("aa"), env = { PLUGGY_ENCRYPTION_KEY: Buffer.alloc(32, 1).toString("base64url"), PLUGGY_ENCRYPTION_KEY_VERSION: "1" };
const syncToken = "s".repeat(48), agentToken = "p".repeat(48);
const saved = { userId: session.userId, clientId, revision: 3, reconciliationEnabled: true, fromOn: "2026-12-01", encryptedSecret: encryptPluggySecret("provider-secret", { userId: session.userId, clientId }, env) };
type Method = (...input: never[]) => unknown;

/** Any repository method a test does not provide fails, so reaching storage by mistake is noticed. */
function openPluggy(t: TestContext, methods: Record<string, Method> = {}) {
  const repository = new Proxy(methods, { get: (target, name: string) => target[name] ?? (() => { throw new Error(`secret storage error: ${name}`); }) });
  const api = openApi(t, { pluggyRepository: repository });
  setForTest(t, process.env, { ...env, PLUGGY_SYNC_TOKEN: syncToken, PLUGGY_AGENT_API_TOKEN: agentToken });
  return api;
}

test("as rotas da Pluggy exigem a sessão do dono e nunca aceitam a credencial do Hermes", async t => {
  openPluggy(t);
  const routes: Array<[handler: (request: Request) => Promise<Response>, method: string]> = [
    [settings.GET, "GET"], [settings.PATCH, "PATCH"], [connections.GET, "GET"], [connections.POST, "POST"], [connections.PATCH, "PATCH"], [connections.PUT, "PUT"], [connections.DELETE, "DELETE"],
    [dashboard.GET, "GET"], [review.GET, "GET"], [review.POST, "POST"], [preview.POST, "POST"], [webSync.POST, "POST"],
  ];
  for (const [handler, method] of routes) {
    const body = method === "GET" ? undefined : {};
    const refused: Array<[Send, number]> = [[{ as: "anonymous" }, 401], [{ as: "mcp" }, 403], ...(body ? [[{ headers: { "x-csrf-token": "wrong" } }, 403]] as Array<[Send, number]> : [])];
    for (const [options, status] of refused) assert.equal((await send(handler, "/", { method, body, ...options })).status, status, `${method} ${JSON.stringify(options)}`);
  }
  const forbidden = await send(review.POST, "/", { method: "POST", body: {}, as: "mcp" });
  assert.equal(forbidden.headers.get("cache-control"), "no-store");
  // Storage failures stay generic.
  const failed = await send(settings.GET, "/");
  assert.deepEqual([failed.status, failed.body.error.code], [503, "PLUGGY_UNAVAILABLE"]);
  assert.doesNotMatch(failed.text, /secret/);
});

test("a coleta agendada e o agente usam credenciais próprias, distintas e longas", async t => {
  openPluggy(t, { getSettings: async () => null });
  const body = { requestId: id("1") };
  const call = (handler: (request: Request) => Promise<Response>, token: string) => send(handler, "/", { method: "POST", body, as: "anonymous", headers: { authorization: `Bearer ${token}` } });
  for (const [handler, refused] of [[cronSync.POST, [apiToken, agentToken, ""]], [agent.POST, [apiToken, syncToken, ""]]] as const) {
    for (const token of refused) assert.equal((await call(handler, token)).status, 401);
  }
  assert.equal((await call(cronSync.POST, syncToken)).body.data.status, "paused");
  assert.equal((await call(agent.POST, agentToken)).status, 409);
  assert.deepEqual((await send(agent.GET, "/", { as: "anonymous", headers: { authorization: `Bearer ${agentToken}` } })).body.data, []);

  const request = (token: string) => new Request("https://marvin.test", { headers: { authorization: `Bearer ${token}` } });
  const tokens = { PLUGGY_SYNC_TOKEN: syncToken, PLUGGY_AGENT_API_TOKEN: agentToken, MCP_API_TOKEN: apiToken };
  assert.equal(pluggyBearerIsValid(request(apiToken), "sync", { ...tokens, PLUGGY_SYNC_TOKEN: apiToken }), false, "igual à do Hermes");
  assert.equal(pluggyBearerIsValid(request(syncToken), "agent", { ...tokens, PLUGGY_AGENT_API_TOKEN: syncToken }), false, "igual entre os escopos");
  assert.equal(pluggyBearerIsValid(request("x".repeat(31)), "sync", { ...tokens, PLUGGY_SYNC_TOKEN: "x".repeat(31) }), false, "curta");
  assert.equal(pluggyBearerIsValid(request("x".repeat(32)), "sync", { ...tokens, PLUGGY_SYNC_TOKEN: "x".repeat(32) }), true);
});

test("a chave da Pluggy é validada, cifrada e trocada só junto com o Client ID, sem voltar na resposta", async t => {
  t.mock.timers.enable({ apis: ["Date"], now: new Date("2026-12-27T15:00:00Z") });
  let current: typeof saved | null = null, conflict = false;
  const writes: Array<[revision: number | null, input: typeof saved]> = [];
  openPluggy(t, {
    getSettings: async () => current, getStatus: async () => current && { ...current, lastRunAt: null }, listConnections: async () => [{ id: id("1"), itemId: id("2"), name: "Banco" }],
    saveSettings: async (_user: string, revision: number | null, input: typeof saved) => { if (conflict) return null; writes.push([revision, input]); return current = { ...saved, ...input }; },
  });
  const validated = t.mock.method(pluggyClient, "validateCredentials", async () => undefined);
  t.mock.method(pluggyClient, "getItem", async () => { throw new PluggyClientError("not_found", 404); });
  const save = (body: object) => send(settings.PATCH, "/", { method: "PATCH", body });
  for (const body of [{}, { clientId }, { clientSecret: "x" }, { clientId, clientSecret: "x", reconciliationEnabled: true }, { clientId, clientSecret: "x", fromOn: "2026-12-28" }, { clientId, clientSecret: "x", fromOn: "2026-09-27" }]) {
    assert.equal((await save(body)).status, 400, JSON.stringify(body));
  }
  assert.deepEqual([writes.length, validated.mock.callCount()], [0, 0]);

  const first = await save({ clientId, clientSecret: "provider-secret", reconciliationEnabled: true, fromOn: "2026-09-28" });
  assert.deepEqual([first.status, first.body.data], [200, { clientId, configured: true, reconciliationEnabled: true, fromOn: "2026-09-28", lastRunAt: null }]);
  assert.equal(writes[0]![0], null);
  assert.equal(decryptPluggySecret(writes[0]![1].encryptedSecret, { userId: session.userId, clientId }), "provider-secret");
  assert.equal((await save({ reconciliationEnabled: false })).status, 200);
  assert.deepEqual([writes[1]![0], writes[1]![1].encryptedSecret, validated.mock.callCount()], [3, writes[0]![1].encryptedSecret, 1], "pausar não troca a chave");

  assert.equal((await save({ clientId: id("bb") })).status, 400);
  assert.equal((await save({ clientId: id("bb"), clientSecret: "other", reconciliationEnabled: true })).status, 200, "a aplicação do Passport não enxerga os itens da aplicação antiga");
  assert.equal(writes.at(-1)![1].reconciliationEnabled, false, "outra aplicação começa pausada");
  conflict = true;
  assert.equal((await save({ reconciliationEnabled: true })).status, 409);
  t.mock.method(pluggyClient, "validateCredentials", async () => { throw new PluggyClientError("unauthorized", 401); });
  assert.deepEqual([(await save({ clientSecret: "wrong" })).status, writes.length], [422, 3]);
});

test("conexões têm limite de cinco e só vinculam contas do mesmo tipo", async t => {
  const connection = (suffix: string) => ({ id: id(suffix), itemId: id(`e${suffix}`), name: "Banco" });
  let rows = [connection("1")], current: typeof saved | null = saved, saves = true;
  const links: unknown[] = [], changed: unknown[] = [];
  const { service } = openPluggy(t, {
    getSettings: async () => current, listConnections: async () => rows,
    listAccountLinks: async () => [{ connectionId: id("2"), externalAccountId: id("b"), accountId: id("f"), unreadable: [] }],
    addConnection: async () => saves ? connection("9") : null, saveAccountLinks: async (...input: unknown[]) => { links.push(input); return saves; },
    changeConnection: async (_user: string, _revision: number, ...change: unknown[]) => { changed.push(change); return saves; },
  });
  t.mock.method(pluggyClient, "getItem", async (_credentials: unknown, itemId: string) => { if (itemId === id("e2")) throw new Error("offline"); return { status: "active", lastCollectedAt: null }; });
  t.mock.method(pluggyClient, "listAccounts", async () => [
    { externalAccountId: id("b"), name: "Conta", type: "bank", currency: "BRL" }, { externalAccountId: id("c"), name: "Cartão", type: "credit_card", currency: "BRL" },
  ]);
  const account = (type: "checking" | "savings" | "credit_card" | "cash") => service.createAccount({ name: type, type, currency: "BRL", openingBalanceMinor: 0n, openingDate: "2026-01-01", institutionId: null,
    ...(type === "credit_card" && { cardSettings: { creditLimitMinor: null, closingDay: 20, dueDay: 28, billingTimezone: "America/Sao_Paulo", billingMode: "manual" as const } }) }, type);
  const [checking, savings, card, cash] = [await account("checking"), await account("savings"), await account("credit_card"), await account("cash")];
  const link = (externalAccountId: string, accountId: string | null, connectionId = id("1")) => send(connections.PATCH, "/", { method: "PATCH", body: { connectionId, externalAccountId, accountId } });
  for (const [external, local, status] of [
    [id("b"), checking, 200], [id("b"), savings, 200], [id("c"), card, 200], [id("b"), null, 200],
    [id("b"), card, 422], [id("c"), checking, 422], [id("b"), cash, 422], [id("d"), checking, 422], [id("b"), id("f"), 422],
  ] as const) assert.equal((await link(external, local)).status, status, `${external} → ${local}`);
  assert.equal(links.length, 4);
  assert.equal((await link(id("b"), checking, id("7"))).status, 404);

  const add = () => send(connections.POST, "/", { method: "POST", body: { itemId: id("e9"), name: "Novo" } });
  assert.deepEqual([(await add()).status, (await add()).body.data], [201, { id: id("9") }]);
  saves = false;
  assert.deepEqual([(await add()).status, (await link(id("b"), checking)).status], [409, 409]);
  rows = ["1", "2", "3", "4", "5"].map(connection);
  assert.equal((await add()).body.error.code, "PLUGGY_CONNECTION_LIMIT");

  saves = true;
  const change = (method: "PUT" | "DELETE", body: object) => send(connections[method], "/", { method, body });
  assert.equal((await change("PUT", { connectionId: id("1"), itemId: id("e7") })).status, 200);
  assert.equal((await change("PUT", { connectionId: id("1"), itemId: id("e2") })).status, 503, "o novo item precisa responder");
  assert.equal((await change("DELETE", { connectionId: id("1") })).status, 200);
  assert.equal((await change("DELETE", { connectionId: id("7") })).status, 404);
  assert.deepEqual(changed, [[id("1"), id("e7")], [id("1"), null]]);

  // One bank offline must not hide the others.
  const listed = (await send(connections.GET, "/")).body.data as Array<{ status: string; hasLinks: boolean; accounts: unknown[] }>;
  assert.deepEqual(listed.map(row => [row.status, row.accounts.length, row.hasLinks]), [["active", 2, false], ["unavailable", 0, true], ["active", 2, false], ["active", 2, false], ["active", 2, false]]);
  t.mock.method(pluggyClient, "getItem", async () => ({ status: "expired", lastCollectedAt: null }));
  assert.equal((await change("PUT", { connectionId: id("1"), itemId: id("e8") })).status, 422, "um item sem contas não desfaz os vínculos");
  t.mock.method(pluggyClient, "getItem", async () => { throw new PluggyClientError("unauthorized", 401); });
  assert.equal((await send(connections.GET, "/")).body.data[0].status, "unauthorized");
  t.mock.method(pluggyClient, "getItem", async () => { throw new PluggyClientError("unverified_connector"); });
  assert.equal((await send(connections.GET, "/")).body.data[0].status, "unverified");
  current = null;
  assert.deepEqual((await send(connections.GET, "/")).body.data, []);
  assert.equal((await add()).status, 400);
});

test("o extrato da Pluggy recusa período inválido e descarta a resposta se a configuração mudou", async t => {
  t.mock.timers.enable({ apis: ["Date"], now: new Date("2026-12-27T15:00:00Z") });
  let revision = 3, configured = true;
  openPluggy(t, { getSettings: async () => configured ? { ...saved, revision: revision++ } : null, listConnections: async () => [] });
  const read = (query: string) => send(dashboard.GET, `/?${query}`);
  assert.equal((await read("from=2026-12-31&to=2026-12-01")).status, 422);
  assert.equal((await read("from=2020-01-01&to=2020-01-31")).body.data.coverage, "unavailable");
  assert.equal((await read("from=2026-12-01&to=2026-12-31")).status, 409);
  configured = false;
  assert.equal((await read("from=2026-12-01&to=2026-12-31")).status, 404);
});
