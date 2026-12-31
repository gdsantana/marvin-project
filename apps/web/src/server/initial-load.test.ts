import assert from "node:assert/strict";
import { test } from "node:test";
import { FinanceService } from "@finance/domain";
import { MemoryRepository } from "@finance/domain/memory";
import { initialWorkspaceState, withInitialLoad } from "../components/workspace-initial";
import { initialPaths, revisionKey, sessionPath, spaceEntryKey, spacesPath } from "../components/workspace-queries";
import { type WorkspaceClient } from "../components/workspace-client";
import { financeRevision, notifyFinanceChanges } from "./finance-events";
import { readInitialLoad } from "./initial-load";
import { testAccess, testRuntime } from "./test-runtime";

const token = "a".repeat(43);
const session = { userId: "3b68c5e8-e4b7-43f1-8ce8-e8d16a0cba54", username: "owner", csrfToken: "csrf", expiresAt: new Date(), dashboardPreferences: { cycleStartDay: 11, periodMode: "financial" } };

async function withRuntime(work: (repository: MemoryRepository) => Promise<void>) {
  const runtime = globalThis as Record<string, unknown>, keys = ["marvinFinanceRuntime", "marvinAuth"];
  const previous = keys.map(key => [key, runtime[key]] as const);
  const repository = new MemoryRepository();
  Object.assign(runtime, { marvinFinanceRuntime: testRuntime({ service: new FinanceService(repository) }), marvinAuth: { readSession: async (value: string) => value === token ? session : null } });
  try { await work(repository); }
  finally { for (const [key, value] of previous) if (value === undefined) delete runtime[key]; else runtime[key] = value; }
}

function network() {
  const requests: string[] = [];
  const client: WorkspaceClient = { request: async path => { requests.push(path); return Response.json({ ok: true, data: null }); }, subscribe: () => () => undefined, accountHref: id => id };
  return { requests, client };
}

test("the page carries financial data only for a valid session and a known screen", () => withRuntime(async repository => {
  assert.equal(await readInitialLoad("/", undefined), null);
  assert.equal(await readInitialLoad("/", "b".repeat(43)), null);
  assert.equal(await readInitialLoad("/", "short"), null);
  assert.equal(await readInitialLoad(null, token), null);
  assert.equal(await readInitialLoad("/unknown", token), null);
  // The link has its own period, so only the session and the version of the data come along.
  assert.deepEqual(Object.keys((await readInitialLoad("/entries?from=2026-01-01&to=2026-01-31", token))!).sort(), [sessionPath, revisionKey, spaceEntryKey, spacesPath].sort());
  assert.equal(repository.transactionCount, 0);
}));

test("each screen receives every answer it will ask for", () => withRuntime(async repository => {
  const service = new FinanceService(repository);
  const accountId = "fc67c6e4-714a-4cc6-9a44-577b50a98456";
  for (const [target, section] of [["/", "overview"], ["/entries", "entries"], ["/new", "entries"], ["/accounts", "accounts"], ["/statements", "statements"], ["/investments", "investments"], ["/reports", "reports"]] as const) {
    const initial = await readInitialLoad(target, token);
    assert.deepEqual(Object.keys(initial!).sort(), [revisionKey, spaceEntryKey, sessionPath, spacesPath, ...initialPaths(section, session.dashboardPreferences as never)].sort(), target);
    assert.ok(Object.entries(initial!).every(([path, answer]) => path === revisionKey || path === spaceEntryKey || (answer as { ok: boolean }).ok));
    const state = initialWorkspaceState(withInitialLoad(network().client, initial).client, section);
    assert.equal(state?.csrf, "csrf");
    assert.ok(state?.data, target);
  }
  const lots = (initial: Record<string, unknown> | null) => Object.keys(initial!).filter(path => path.includes("investments/lots"));
  assert.deepEqual(lots(await readInitialLoad("/investments", token)), []);
  const broker = await service.createAccount({ name: "Corretora", type: "investment", currency: "BRL", openingBalanceMinor: 0n, openingDate: "2026-01-01", institutionId: await service.createInstitution({ name: "Corretora" }, "institution") }, "broker");
  const investments = await readInitialLoad("/investments", token);
  assert.deepEqual([lots(investments).length, lots(investments)[0]!.includes(broker)], [1, true]);
  assert.ok(Object.keys(investments!).some(path => path.includes("investments/assets")));
  // An account that does not exist loses only its own report, which the screen then asks for by itself.
  const account = await readInitialLoad(`/accounts/${accountId}`, token);
  assert.ok(Object.keys(account!).some(path => path.startsWith("/api/v1/workspace?")));
}));

test("the server prepares nothing when the person takes part in more than one space", () => withRuntime(async repository => {
  const overview = async () => ({ spaces: [{ id: testAccess.spaceId }, { id: "another-space" }], invitations: [] });
  (globalThis as Record<string, unknown>).marvinFinanceRuntime = testRuntime({ service: new FinanceService(repository) }, { overview } as never);
  assert.equal(await readInitialLoad("/", token), null, "only the browser tab knows which space is open");
}));

test("a failed read leaves the page to load by itself", () => withRuntime(async () => {
  (globalThis as Record<string, unknown>).marvinAuth = { readSession: async () => { throw new Error("offline"); } };
  assert.equal(await readInitialLoad("/", token), null);
}));

test("each prepared answer is used once and never after the first load", async () => {
  const { client: base, requests } = network();
  const initial = { "/api/a": { ok: true, data: 1 }, "/api/b": { ok: true, data: 2 } };
  const load = withInitialLoad(base, initial);
  assert.deepEqual(load.client.initial?.("/api/a"), { ok: true, data: 1 });
  assert.equal(load.client.takeInitial?.("/api/a"), true);
  assert.equal(load.client.takeInitial?.("/api/a"), false);
  assert.equal(load.client.initial?.("/api/a"), undefined);
  assert.equal(load.client.takeInitial?.("/api/unknown"), false);
  load.markUsed();
  assert.ok(load.client.initial?.("/api/b"), "partes carregadas depois ainda encontram a resposta");
  load.discard();
  assert.equal(load.client.takeInitial?.("/api/b"), false);
  await load.client.request("/api/a");
  assert.deepEqual(requests, ["/api/a"]);
  // The router may reuse the payload after a new login.
  assert.equal(withInitialLoad(base, initial).client.initial?.("/api/b"), undefined);
  assert.equal(initialWorkspaceState(base, "overview"), null);
});

test("a database that does not answer leaves the page to load by itself", () => withRuntime(async () => {
  (globalThis as Record<string, unknown>).marvinAuth = { readSession: () => new Promise(() => undefined) };
  const startedAt = performance.now();
  assert.equal(await readInitialLoad("/", token, 50), null);
  assert.ok(performance.now() - startedAt < 1_000);
}));

test("a change made while the page is read, or before it connects, is noticed", () => withRuntime(async () => {
  const listed = MemoryRepository.prototype.transaction;
  let changed = false;
  MemoryRepository.prototype.transaction = function (this: MemoryRepository, ...args: Parameters<typeof listed>) {
    if (!changed) { changed = true; notifyFinanceChanges(testAccess.spaceId); }
    return listed.apply(this, args);
  } as typeof listed;
  try { assert.notEqual((await readInitialLoad("/", token))![revisionKey], financeRevision(testAccess.spaceId)); }
  finally { MemoryRepository.prototype.transaction = listed; }

  const sources: EventTarget[] = [], previous = globalThis.EventSource;
  globalThis.EventSource = class extends EventTarget { constructor() { super(); sources.push(this); } close() { /* nothing to release */ } } as never;
  try {
    const { WorkspaceClientContext } = await import("../components/workspace-client");
    const base = (WorkspaceClientContext as unknown as { _currentValue: WorkspaceClient })._currentValue;
    const refreshes = (initial: Record<string, unknown> | null, revision: string) => {
      let count = 0;
      const stop = withInitialLoad(base, initial).client.subscribe(() => { count++; });
      const source = sources.at(-1)!;
      source.dispatchEvent(new Event("open"));
      source.dispatchEvent(new MessageEvent("revision", { data: revision }));
      const first = count;
      source.dispatchEvent(new Event("open"));
      stop();
      return [first, count];
    };
    assert.deepEqual(refreshes({ [revisionKey]: "p:1" }, "p:1"), [0, 1], "sem mudança, só a reconexão recarrega");
    assert.deepEqual(refreshes({ [revisionKey]: "p:1" }, "p:2"), [1, 2]);
    assert.deepEqual(refreshes(null, "p:1"), [1, 2], "sem versão conhecida, confere os dados");
  } finally { globalThis.EventSource = previous; }
}));

test("after a change, parts of the screen that start later ask for new data", () => {
  const { client } = withInitialLoad(network().client, { "/api/late": { ok: true, data: 1 } });
  client.discardInitial?.();
  assert.equal(client.initial?.("/api/late"), undefined);
  assert.equal(client.takeInitial?.("/api/late"), false);
});
