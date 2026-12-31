import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { apiToken, origin, send, session, sessionToken, setForTest } from "./test-api";
import { POST as login } from "../app/api/auth/login/route";
import { DELETE as logout, GET as readSessionRoute } from "../app/api/auth/session/route";
import { GET as readPreferences, PATCH as savePreferences } from "../app/api/auth/preferences/route";
import { GET as events } from "../app/api/events/route";
import { originIsAllowed, readSession } from "./auth";
import { notifyFinanceChanges } from "./finance-events";
import { testAccess, testRuntime } from "./test-runtime";

function openAuth(t: TestContext, methods: Record<string, (...input: never[]) => unknown> = {}) {
  setForTest(t, process.env, { APP_ORIGIN: origin, MCP_API_TOKEN: apiToken });
  setForTest(t, globalThis, { marvinFinanceRuntime: testRuntime({}), marvinAuth: { readSession: async (token: string) => token === sessionToken ? session : null, ...methods } });
}
const cookiesOf = (headers: Headers) => Object.fromEntries(headers.getSetCookie().map(cookie => { const [pair, ...rest] = cookie.split("; "); const [name, value] = pair!.split("="); return [name, { value, options: rest.join("; ") }]; }));

test("o login valida a entrada antes do banco, grava cookies protegidos e distingue as falhas", async t => {
  const calls: unknown[][] = [];
  let answer: unknown = { status: "authenticated", token: "test-token", csrfToken: "csrf" };
  openAuth(t, { login: async (...input) => { calls.push(input); if (answer instanceof Error) throw answer; return answer; } });
  const enter = (body: unknown, headers?: Record<string, string>) => send(login, "/api/auth/login", { method: "POST", as: "anonymous", body, headers: { origin, ...headers } });
  const credentials = { username: " Owner ", password: " secret " };
  assert.equal((await enter({ password: "secret" })).status, 400);
  assert.equal((await enter("{")).status, 400);
  assert.equal((await enter({ ...credentials, password: "x".repeat(8192) })).status, 413);
  assert.equal((await enter(credentials, { origin: "https://evil.test" })).status, 403);
  assert.deepEqual(calls, []);

  const entered = await enter(credentials);
  assert.deepEqual([entered.status, entered.headers.get("cache-control"), calls], [200, "no-store", [["owner", " secret "]]]);
  const { marvin_session, marvin_csrf } = cookiesOf(entered.headers);
  assert.equal(marvin_session!.value, "test-token");
  assert.match(marvin_session!.options, /HttpOnly/i);
  assert.match(marvin_session!.options, /SameSite=strict/i);
  assert.equal(marvin_csrf!.value, "csrf");
  assert.doesNotMatch(marvin_csrf!.options, /HttpOnly/i, "a interface precisa ler este token");

  for (const [next, status] of [[{ status: "invalid" }, 401], [{ status: "rate_limited" }, 429], [new Error("private database error"), 503]] as const) {
    answer = next;
    const failed = await enter(credentials);
    assert.equal(failed.status, status);
    assert.deepEqual(failed.headers.getSetCookie(), []);
    assert.doesNotMatch(failed.text, /private/);
    assert.equal(failed.headers.get("retry-after"), status === 429 ? "900" : null);
  }
});

test("a sessão expõe só o necessário e sair revoga o acesso, apaga os cookies e exige origem e token", async t => {
  const revoked: unknown[] = [];
  openAuth(t, { revokeSession: async token => { revoked.push(token); } });
  const { status, body, headers } = await send(readSessionRoute, "/api/auth/session");
  assert.deepEqual([status, headers.get("cache-control"), body.data], [200, "no-store", {
    authenticated: true, csrfToken: "csrf", user: { id: session.userId, username: "owner" }, dashboardPreferences: session.dashboardPreferences,
  }]);
  assert.deepEqual((await send(readSessionRoute, "/api/auth/session", { as: "anonymous" })).body.data, { authenticated: false, csrfToken: null, user: null, dashboardPreferences: null });

  const leave = (options: object = {}) => send(logout, "/api/auth/session", { method: "DELETE", ...options });
  for (const options of [{ headers: { origin: "https://evil.test" } }, { headers: { "x-csrf-token": "wrong" } }, { cookies: { marvin_session: sessionToken } }, { cookies: { marvin_session: sessionToken, marvin_csrf: "wrong" } }]) {
    assert.equal((await leave(options)).status, 403);
  }
  assert.deepEqual(revoked, []);
  const left = await leave();
  assert.deepEqual([left.status, revoked], [200, [sessionToken]]);
  for (const cookie of Object.values(cookiesOf(left.headers))) assert.match(`${cookie.value};${cookie.options}`, /^;.*Max-Age=0/i);
  // An expired session still clears the browser.
  const expired = await leave({ cookies: {} });
  assert.deepEqual([expired.status, Object.keys(cookiesOf(expired.headers)).length, revoked.length], [200, 2, 1]);

  openAuth(t, { readSession: async () => { throw new Error("private"); } });
  for (const answer of [await leave(), await send(readSessionRoute, "/api/auth/session")]) {
    assert.equal(answer.status, 503);
    assert.doesNotMatch(answer.text, /private/);
  }
});

test("só a interface altera as preferências do painel, e o Hermes apenas consulta", async t => {
  const updates: unknown[][] = [];
  let preferences: unknown = session.dashboardPreferences;
  openAuth(t, { readDashboardPreferences: async () => preferences, updateDashboardPreferences: async (...input) => { updates.push(input); return preferences; } });
  const read = await send(readPreferences, "/api/auth/preferences", { as: "mcp" });
  assert.deepEqual([read.status, read.headers.get("cache-control"), read.body.data], [200, "no-store", preferences]);
  const save = (body: unknown, options: object = {}) => send(savePreferences, "/api/auth/preferences", { method: "PATCH", body, ...options });
  for (const [status, body, options] of [
    [403, { cycleStartDay: 5 }, { as: "mcp" }], [401, { cycleStartDay: 5 }, { as: "anonymous" }], [403, { cycleStartDay: 5 }, { headers: { "x-csrf-token": "wrong" } }],
    [400, { cycleStartDay: 32 }], [400, {}], [413, { cycleStartDay: 5, extra: "x".repeat(1024) }],
  ] as const) assert.equal((await save(body, options)).status, status, JSON.stringify([status, options]));
  assert.deepEqual(updates, []);
  assert.equal((await save({ cycleStartDay: 5 })).status, 200);
  assert.deepEqual(updates, [[session.userId, { cycleStartDay: 5 }]]);
  preferences = null;
  assert.equal((await send(readPreferences, "/api/auth/preferences", { as: "mcp" })).status, 404);
  assert.equal((await save({ cycleStartDay: 5 })).status, 401);
});

test("o canal de eventos só abre com sessão e avisa quando os dados mudam", async t => {
  openAuth(t);
  assert.equal((await send(events, "/api/events", { as: "anonymous" })).status, 401);
  assert.equal((await send(events, "/api/events", { as: "mcp" })).status, 401);
  const page = new AbortController();
  const { status, headers, response } = await send(events, "/api/events", { signal: page.signal });
  assert.deepEqual([status, headers.get("content-type")], [200, "text/event-stream; charset=utf-8"]);
  const reader = response.body!.getReader(), read = async () => new TextDecoder().decode((await reader.read()).value);
  assert.match(await read(), /^: connected\n\nevent: revision\ndata: /);
  notifyFinanceChanges(testAccess.spaceId);
  assert.equal(await read(), "event: finance-changed\ndata: {}\n\n");
  page.abort();
  assert.equal((await reader.read()).done, true);
  openAuth(t, { readSession: async () => { throw new Error("offline"); } });
  assert.equal((await send(events, "/api/events")).status, 401);
});

test("tokens malformados não consultam o banco e origem ausente ou mal configurada é recusada", async t => {
  openAuth(t, { readSession: async () => assert.fail("não deveria consultar o banco") });
  for (const token of ["old.payload.signature", undefined, "a".repeat(42), "a".repeat(44)]) assert.equal(await readSession(token), null);
  const from = (value?: string) => new Request(origin, { headers: value ? { origin: value } : {} });
  setForTest(t, process.env, { APP_ORIGIN: `${origin}/painel` });
  assert.deepEqual([from(origin), from("https://other.test"), from()].map(originIsAllowed), [true, false, false]);
  for (const APP_ORIGIN of ["not a URL", undefined]) {
    setForTest(t, process.env, { APP_ORIGIN });
    assert.equal(originIsAllowed(from(origin)), false);
  }
});
