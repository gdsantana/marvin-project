import assert from "node:assert/strict";
import { test } from "node:test";
import { FinanceService } from "@finance/domain";
import { MemoryRepository } from "@finance/domain/memory";
import { initialWorkspaceState, withInitialLoad } from "../components/workspace-initial";
import { initialPaths, sessionPath } from "../components/workspace-queries";
import type { WorkspaceClient } from "../components/workspace-client";
import { readInitialLoad } from "./initial-load";

const token = "a".repeat(43);
const session = { userId: "3b68c5e8-e4b7-43f1-8ce8-e8d16a0cba54", username: "owner", csrfToken: "csrf", expiresAt: new Date(), dashboardPreferences: { cycleStartDay: 11, periodMode: "financial" } };

async function withRuntime(work: (repository: MemoryRepository) => Promise<void>) {
  const runtime = globalThis as Record<string, unknown>, keys = ["marvinFinance", "marvinRepository", "marvinAuth"];
  const previous = keys.map(key => [key, runtime[key]] as const);
  const repository = new MemoryRepository();
  Object.assign(runtime, { marvinRepository: repository, marvinFinance: new FinanceService(repository), marvinAuth: { readSession: async (value: string) => value === token ? session : null } });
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
  assert.equal(await readInitialLoad("/entries?from=2026-01-01&to=2026-01-31", token), null);
  assert.equal(repository.transactionCount, 0);
}));

test("each screen receives every answer it will ask for", () => withRuntime(async () => {
  const accountId = "fc67c6e4-714a-4cc6-9a44-577b50a98456";
  for (const [target, section] of [["/", "overview"], ["/entries", "entries"], ["/new", "entries"], ["/accounts", "accounts"], ["/statements", "statements"], ["/investments", "investments"], ["/reports", "reports"]] as const) {
    const initial = await readInitialLoad(target, token);
    assert.deepEqual(Object.keys(initial!).sort(), [sessionPath, ...initialPaths(section, session.dashboardPreferences as never)].sort(), target);
    assert.ok(Object.values(initial!).every(answer => (answer as { ok: boolean }).ok));
    const state = initialWorkspaceState(withInitialLoad(network().client, initial).client, section);
    assert.equal(state?.csrf, "csrf");
    assert.ok(state?.data, target);
  }
  // An account that does not exist loses only its own report, which the screen then asks for by itself.
  const account = await readInitialLoad(`/accounts/${accountId}`, token);
  assert.ok(Object.keys(account!).some(path => path.startsWith("/api/v1/workspace?")));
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
