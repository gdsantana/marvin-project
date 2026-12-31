import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { POST } from "../../../app/api/webhooks/pluggy/route";
import { POST as scheduledSync } from "../../../app/api/v1/pluggy/sync/route";
import { origin, session, setForTest } from "../../test-api";
import { testRuntime } from "../../test-runtime";

const id = (suffix: string) => `45b69850-aded-442f-a8b9-${suffix.padStart(12, "0")}`;
const token = "a1".repeat(32), itemId = id("1"), clientId = id("aa"), minute = 60_000;
const notice = { event: "item/updated", eventId: id("e0"), itemId, clientId, triggeredBy: "SYNC" };

async function post(body: unknown = notice, query = `?token=${token}`, headers: Record<string, string> = {}) {
  const response = await POST(new Request(`${origin}/api/webhooks/pluggy${query}`, { method: "POST", body: typeof body === "string" ? body : JSON.stringify(body), headers }));
  assert.equal(await response.text(), "", "a resposta nunca traz conteúdo");
  return response.status;
}

/** Counts what an accepted notice starts. `startRun` is the first thing a collection does, and here it says how it ended. */
function open(t: TestContext, { enabled = true, broken = false, run = async () => "succeeded" }: { enabled?: boolean; broken?: boolean; run?: (count: number) => Promise<string> } = {}) {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const runs: Array<string | null> = [];
  let reads = 0;
  setForTest(t, globalThis, { marvinPluggyNotices: undefined, marvinFinanceRuntime: testRuntime({ service: {}, pluggyRepository: {
    getSettings: async () => {
      reads++;
      if (broken) throw new Error("secret storage error");
      return { userId: session.userId, clientId, revision: 1, reconciliationEnabled: enabled, fromOn: "2026-01-01" };
    },
    listConnections: async () => [{ id: id("c1"), itemId, name: "Banco" }],
    startRun: async (_user: string, _revision: number, _requestId: string, scheduledOn: string | null) => {
      runs.push(scheduledOn);
      return { status: "existing", run: { status: await run(runs.length), finishedAt: null, retrieved: 0, pending: 0 } };
    },
  } }) });
  setForTest(t, process.env, { PLUGGY_WEBHOOK_TOKEN: token });
  const settle = async () => { for (let turn = 0; turn < 50; turn++) await new Promise(resolve => setImmediate(resolve)); };
  const pass = async (ms: number) => { await settle(); t.mock.timers.tick(ms); await settle(); };
  return { runs, reads: () => reads, settle, pass };
}

test("only a request with the exact key reaches the application", async t => {
  const { runs, reads, settle } = open(t);
  for (const query of ["", "?token=", "?token", `?token=${token.slice(1)}`, `?token=${token}0`, `?token=${token.toUpperCase()}`, `?Token=${token}`, `?token=wrong&token=${token}`, `?key=${token}`]) {
    assert.equal(await post(notice, query), 401, query);
  }
  assert.equal(await post(notice, "", { authorization: `Bearer ${token}` }), 401);
  await settle();
  assert.deepEqual([runs, reads()], [[], 0], "nada é lido do banco antes da chave");

  assert.equal(await post(), 200);
  await settle();
  assert.deepEqual(runs, [null], "não conta como a conferência diária");
});

test("the route does not exist without a well-formed key", async t => {
  const { runs, settle } = open(t);
  for (const value of [undefined, "", "short", "a".repeat(63), token.toUpperCase()]) {
    setForTest(t, process.env, { PLUGGY_WEBHOOK_TOKEN: value });
    assert.equal(await post(notice, `?token=${value ?? ""}`), 404);
  }
  await settle();
  assert.deepEqual(runs, []);
});

test("a large or malformed body is refused, and anything else is acknowledged and starts nothing", async t => {
  const { runs, settle } = open(t);
  assert.equal(await post({ ...notice, extra: "x".repeat(70_000) }), 413);
  assert.equal(await post(notice, undefined, { "content-length": "70000" }), 413);
  assert.equal(await post("not json"), 400);
  for (const change of [{ event: "item/error" }, { event: "transactions/created" }, { event: 1 }, { itemId: id("9") }, { itemId: undefined }, { itemId: "x" }, { clientId: id("bb") }]) {
    assert.equal(await post({ ...notice, ...change }), 200, JSON.stringify(change));
  }
  for (const body of ["[]", "null", "1"]) assert.equal(await post(body), 200);
  await settle();
  assert.deepEqual(runs, []);
  assert.equal(await post({ event: "item/updated", itemId }), 200);
  await settle();
  assert.equal(runs.length, 1, "o clientId falta nos exemplos da Pluggy");
});

test("nothing runs while the reconciliation is paused", async t => {
  const { runs, settle } = open(t, { enabled: false });
  assert.equal(await post(), 200);
  await settle();
  assert.deepEqual(runs, []);
});

test("a storage failure asks Pluggy to retry", async t => {
  const { runs, settle } = open(t, { broken: true });
  assert.equal(await post(), 503);
  await settle();
  assert.deepEqual(runs, []);
});

test("the answer does not wait for the collection, and any number of notices becomes one collection per gap", async t => {
  let finish = (_status: string) => {};
  const { runs, settle, pass } = open(t, { run: count => count === 1 ? new Promise(resolve => { finish = resolve; }) : Promise.resolve("succeeded") });
  for (let count = 0; count < 20; count++) assert.equal(await post({ ...notice, eventId: id(String(count)) }), 200);
  await settle();
  assert.equal(runs.length, 1);
  finish("succeeded");
  await pass(4 * minute);
  assert.equal(runs.length, 1);
  await pass(minute);
  assert.equal(runs.length, 2, "os avisos que chegaram durante a primeira");
  await post();
  await pass(4 * minute);
  assert.equal(runs.length, 2);
  await pass(minute);
  assert.equal(runs.length, 3);
  await pass(60 * minute);
  assert.equal(runs.length, 3, "sem avisos, nada roda");
  await post();
  await settle();
  assert.equal(runs.length, 4, "depois do intervalo, a leitura é imediata");
});

test("a collection that found the bank busy is tried again, and a new notice has its own tries", async t => {
  const { runs, settle, pass } = open(t, { run: async () => "partial" });
  await post();
  for (let turn = 0; turn < 6; turn++) await pass(5 * minute);
  assert.equal(runs.length, 3);
  await post();
  await pass(5 * minute);
  await settle();
  assert.equal(runs.length, 5);
  await post();
  for (let turn = 0; turn < 8; turn++) await pass(5 * minute);
  assert.equal(runs.length, 8);
});

test("a collection stuck in the database does not hold the next notices", async t => {
  const { runs, pass } = open(t, { run: count => count === 1 ? new Promise(() => {}) : Promise.resolve("succeeded") });
  await post();
  await pass(3 * minute);
  await pass(5 * minute);
  assert.equal(runs.length, 2);
});

/** Three participations: two people read the same bank, each in their own space, and a third one no longer has access. */
function openMany(t: TestContext, statuses: Record<string, () => Promise<string>> = {}) {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const people = { ana: id("a1"), bruno: id("b1"), carla: id("c9"), diego: id("d9") };
  const runs: string[] = [];
  const nameOf = (userId: string) => Object.entries(people).find(([, known]) => known === userId)![0];
  setForTest(t, globalThis, { marvinPluggyNotices: undefined, marvinFinanceRuntime: testRuntime(scope => {
    const { userId } = scope.actor as { userId: string }, name = nameOf(userId);
    assert.equal(scope.spaceId, `space-${name}`);
    return { service: {}, pluggyRepository: {
      getSettings: async () => {
        if (name === "carla") throw Object.assign(new Error("Acesso negado."), { code: "SPACE_FORBIDDEN" });
        return { userId, clientId, revision: 1, reconciliationEnabled: true, fromOn: "2026-01-01" };
      },
      listConnections: async () => [{ id: id("c1"), itemId: name === "diego" ? id("99") : itemId, name: "Banco" }],
      startRun: async (_user: string, _revision: number, _requestId: string, scheduledOn: string | null) => {
        runs.push(`${name}${scheduledOn ? " diária" : ""}`);
        return { status: "existing", run: { status: await (statuses[name]?.() ?? "succeeded"), finishedAt: null, retrieved: 0, pending: name === "ana" ? 2 : 7 } };
      },
    } };
  }, {
    writers: async () => Object.entries(people).map(([name, userId]) => ({ userId, spaceId: `space-${name}`, role: "owner" as const })),
    serviceAccess: async () => ({ userId: people.ana, spaceId: "space-ana", role: "owner" as const }),
  }) });
  setForTest(t, process.env, { PLUGGY_WEBHOOK_TOKEN: token, PLUGGY_SYNC_TOKEN: "s".repeat(48) });
  const settle = async () => { for (let turn = 0; turn < 50; turn++) await new Promise(resolve => setImmediate(resolve)); };
  return { runs, settle };
}

test("a notice reaches everyone who connected that bank, and one person's slow collection does not hold the other's", async t => {
  const { runs, settle } = openMany(t, { ana: () => new Promise(() => {}) });
  assert.equal(await post(), 200);
  await settle();
  assert.deepEqual(runs, ["ana", "bruno"]);
});

test("the daily run collects every participant and answers only about the service space", async t => {
  const { runs, settle } = openMany(t, { bruno: async () => { throw new Error("secret storage error"); } });
  const logged = t.mock.method(console, "error", () => {});
  const response = await scheduledSync(new Request(`${origin}/api/v1/pluggy/sync`, { method: "POST", headers: { authorization: `Bearer ${"s".repeat(48)}` }, body: JSON.stringify({ requestId: id("d1") }) }));
  assert.deepEqual([response.status, (await response.json()).data.pending], [200, 2]);
  await settle();
  assert.deepEqual(runs.sort(), ["ana diária", "bruno diária", "diego diária"], "a falha de uma pessoa não impede as demais");
  assert.doesNotMatch(JSON.stringify(logged.mock.calls.map(call => call.arguments)), /secret/);
});
