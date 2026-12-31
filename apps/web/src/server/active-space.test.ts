import assert from "node:assert/strict";
import test from "node:test";
import { randomUUID } from "node:crypto";
import { SPACE_HEADER } from "@finance/contracts";

class MemoryStorage {
  values = new Map<string, string>();
  getItem(key: string) { return this.values.get(key) ?? null; }
  setItem(key: string, value: string) { this.values.set(key, value); }
  removeItem(key: string) { this.values.delete(key); }
}

let page = 0;
/** Loads the module as a browser tab would, sharing localStorage between tabs. */
async function openTab(shared: MemoryStorage, search = "", own = new MemoryStorage()) {
  const visits: string[] = [];
  const sent: Array<string | null> = [];
  const answer = { response: () => Response.json({ ok: true }) };
  const globals = {
    localStorage: shared, sessionStorage: own,
    window: { location: { search, assign: (path: string) => visits.push(path), reload() {} }, addEventListener() {} },
    fetch: async (_path: string, options?: RequestInit) => { sent.push(new Headers(options?.headers).get(SPACE_HEADER)); return answer.response(); },
  };
  const enter = () => { for (const [name, value] of Object.entries(globals)) Object.defineProperty(globalThis, name, { value, configurable: true, writable: true }); };
  enter();
  const client = await import(`../components/active-space.ts?tab=${page++}`) as typeof import("../components/active-space");
  return { client, enter, visits, sent, answer, own };
}

test("the active space belongs to the tab and to the person who chose it", async () => {
  const [casa, viagem] = [randomUUID(), randomUUID()];
  const shared = new MemoryStorage();
  const first = await openTab(shared);
  first.client.rememberUser("ana");
  first.client.switchSpace(casa);
  const reloaded = await openTab(shared, "", first.own);
  assert.equal(reloaded.client.activeSpace(), casa);

  const second = await openTab(shared);
  assert.equal(second.client.activeSpace(), casa, "a new tab starts in the last chosen space");
  second.client.switchSpace(viagem);
  const again = await openTab(shared, "", first.own);
  assert.equal(again.client.activeSpace(), casa, "another tab does not move this one");

  again.client.rememberUser("bruno");
  assert.equal(again.client.activeSpace(), null, "the next person does not inherit the choice");
  const linked = await openTab(shared, `?space=${viagem}`);
  assert.equal(linked.client.activeSpace(), viagem);
  assert.equal((await openTab(shared, "?space=invalid")).client.activeSpace(), null);
});

test("a tab that never chose a space keeps the one it opened with", async () => {
  const [casa, viagem] = [randomUUID(), randomUUID()];
  const shared = new MemoryStorage();
  const first = await openTab(shared);
  first.client.rememberUser("ana");
  assert.equal(first.client.activeSpace(), null);
  const second = await openTab(shared);
  second.client.switchSpace(casa);
  const reloaded = await openTab(shared, "", first.own);
  assert.equal(reloaded.client.activeSpace(), null, "still the user's own space");
  const third = await openTab(shared);
  assert.equal(third.client.activeSpace(), casa);
  (await openTab(shared, "", second.own)).client.switchSpace(viagem);
  assert.equal((await openTab(shared, "", third.own)).client.activeSpace(), casa);
});

test("losing access returns to the own space and stops the page from sending anything", async () => {
  const space = randomUUID();
  const shared = new MemoryStorage();
  const chosen = await openTab(shared);
  chosen.client.switchSpace(space);
  const tab = await openTab(shared, "", chosen.own);
  tab.answer.response = () => Response.json({ ok: false, error: { code: "SPACE_FORBIDDEN" } }, { status: 403 });
  await tab.client.scopedRequest("/api/spaces/other/members");
  assert.deepEqual(tab.visits, [], "administration errors are about the space in the path");
  await tab.client.scopedRequest("/api/v1/accounts");
  assert.deepEqual(tab.visits, ["/"]);
  void tab.client.scopedRequest("/api/v1/accounts", { method: "POST" });
  assert.deepEqual(tab.sent, [space, space], "a form still open must not write to another space");
  const own = await openTab(shared, "", tab.own);
  assert.equal(own.client.activeSpace(), null);
  assert.equal(own.client.takeLostSpaceNotice(), true);
  assert.equal(own.client.takeLostSpaceNotice(), false);
});
