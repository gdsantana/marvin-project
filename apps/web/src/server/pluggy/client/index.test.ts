import assert from "node:assert/strict";
import { test } from "node:test";
import accountsFixture from "../../../../../../fixtures/pluggy/accounts.json";
import items from "../../../../../../fixtures/pluggy/items.json";
import firstPage from "../../../../../../fixtures/pluggy/transactions-page-1.json";
import lastPage from "../../../../../../fixtures/pluggy/transactions-page-2.json";
import cardPage from "../../../../../../fixtures/pluggy/card-transactions.json";
import { PluggyClient, PluggyClientError, type PluggyAccount } from "./index";

const credentials = { clientId: items[0].id, clientSecret: "synthetic-test-credentials" };
const now = () => Date.parse("2026-12-05T08:00:00Z");
const range = { from: "2026-11-01", to: "2026-12-31" };
const bank: PluggyAccount = {
  externalAccountId: accountsFixture.results[0].id,
  name: "Conta teste",
  type: "bank",
  currency: "BRL",
  balanceMinor: null,
  collectedAt: null,
};
const card: PluggyAccount = { ...bank, externalAccountId: accountsFixture.results[1].id, type: "credit_card" };
type MockResponse = (url: URL, init?: RequestInit) => Response;

function mockClient(respond: MockResponse, clock = now, env?: Readonly<Record<string, string | undefined>>) {
  const calls: URL[] = [];
  const fetcher: typeof fetch = async (input, init) => {
    assert.equal(typeof input, "string");
    const url = new URL(input as string);
    assert.equal(url.origin, "https://api.pluggy.ai");
    assert.equal(init?.redirect, "error");
    assert.equal(init?.cache, "no-store");
    calls.push(url);
    return respond(url, init);
  };
  return { client: new PluggyClient(fetcher, clock, env), calls };
}

test("authenticates, shares token and separates current, partial and expired item statuses", async () => {
  const { client, calls } = mockClient((url, init) => {
    if (url.pathname === "/auth") {
      assert.equal(init?.method, "POST");
      assert.deepEqual(JSON.parse(String(init.body)), credentials);
      return Response.json({ apiKey: "private-api-token" });
    }
    assert.equal(new Headers(init?.headers).get("X-API-KEY"), "private-api-token");
    return Response.json(items.find(item => url.pathname.endsWith(item.id)));
  });
  assert.deepEqual((await Promise.all(items.map(item => client.getItem(credentials, item.id)))).map(item => [item.status, item.partial]),
    [["active", false], ["attention", true], ["expired", false], ["attention", true]]);
  assert.equal(calls.filter(url => url.pathname === "/auth").length, 1);
});

test("checks connector identity, versions cached credentials and refreshes a rejected GET token once", async () => {
  const rotated = { ...credentials, clientSecret: "replacement-secret" };
  let auth = 0;
  const { client } = mockClient((url, init) => {
    if (url.pathname === "/auth") {
      auth++;
      return Response.json({ apiKey: `test-token-${auth}` });
    }
    const key = new Headers(init?.headers).get("X-API-KEY");
    if (key === "test-token-1") return new Response(null, { status: 401 });
    return Response.json(key === "test-token-3" ? { ...items[0], connector: { id: 10 } } : items[0]);
  });
  assert.equal((await client.getItem(credentials, items[0].id)).status, "active");
  await assert.rejects(client.getItem(rotated, items[0].id), { code: "unsupported_connector" });
  assert.equal(auth, 3);
});

test("accepts a Pluggy sandbox item only when explicitly enabled in development", async () => {
  const enabled = { NODE_ENV: "development", PLUGGY_ALLOW_SANDBOX: "true" };
  const sandbox = { id: 2, isSandbox: true };
  const load = (connector: { id: number; isSandbox?: boolean }, env: Readonly<Record<string, string | undefined>>) => {
    const { client } = mockClient(url => url.pathname === "/auth"
      ? Response.json({ apiKey: "test" })
      : Response.json({ ...items[0], connector }), now, env);
    return client.getItem(credentials, items[0].id);
  };
  assert.equal((await load(sandbox, enabled)).status, "active");
  await assert.rejects(load(sandbox, { NODE_ENV: "development" }), { code: "unsupported_connector" });
  await assert.rejects(load(sandbox, { ...enabled, NODE_ENV: "production" }), { code: "unsupported_connector" });
  await assert.rejects(load({ id: 10 }, enabled), { code: "unsupported_connector" });
});

test("paginates accounts and represents open card debt as negative balance", async () => {
  const { client, calls } = mockClient(url => {
    if (url.pathname === "/auth") return Response.json({ apiKey: "test" });
    const page = Number(url.searchParams.get("page"));
    const raw = accountsFixture.results[page - 1];
    assert.equal(url.searchParams.get("itemId"), items[0].id);
    return Response.json({ page, totalPages: 2, results: [{ ...raw, balance: Math.abs(raw.balance) }] });
  });
  const accounts = await client.listAccounts(credentials, items[0].id);
  assert.deepEqual(accounts.map(account => [account.type, account.balanceMinor]), [["bank", "125075"], ["credit_card", "-43120"]]);
  assert.equal(calls.filter(url => url.pathname === "/accounts").length, 2);
});

test("reuses the original range with each scoped cursor and keeps civil dates across months", async () => {
  const { client, calls } = mockClient(url => {
    if (url.pathname === "/auth") return Response.json({ apiKey: "test" });
    return Response.json(url.searchParams.has("after") ? lastPage : firstPage);
  });
  const rows = await client.listTransactions(credentials, bank, range);
  assert.equal(rows.length, firstPage.results.length + lastPage.results.length);
  assert.deepEqual(rows.slice(0, 2).map(row => [row.bookedOn, row.occurredAt, row.amountMinor]),
    [["2026-11-30", null, "500000"], ["2026-12-01", null, "-12050"]]);
  for (const request of calls.filter(url => url.pathname === "/v2/transactions")) {
    assert.equal(request.searchParams.get("accountId"), bank.externalAccountId);
    assert.equal(request.searchParams.get("dateFrom"), range.from);
    assert.equal(request.searchParams.get("dateTo"), range.to);
  }
});

test("keeps original purchase time, bill date, arrival and card signs separate", async () => {
  const { client } = mockClient(url => {
    if (url.pathname === "/auth") return Response.json({ apiKey: "test" });
    return Response.json({ ...cardPage, results: cardPage.results.map((tx, index) => {
      if (index !== 0) return tx;
      return { ...tx, creditCardMetadata: { ...tx.creditCardMetadata, transactionDateTime: "2026-12-01T01:15:00Z", billPostDate: "2026-12-02" } };
    }) });
  });
  const rows = await client.listTransactions(credentials, card, { createdAtFrom: "2026-12-01T12:00:00Z" });
  assert.deepEqual(rows.map(row => [row.kind, row.amountMinor]), [["installment", "-10000"], ["credit_purchase", "-8000"], ["statement_payment", "43120"]]);
  assert.equal(rows[0].bookedOn, "2026-12-02");
  assert.equal(rows[0].occurredOn, "2026-11-30");
  assert.equal(rows[0].occurredAt, "2026-12-01T01:15:00.000Z");
  assert.equal(rows[0].createdAt, "2026-12-04T09:00:00.000Z");
  assert.equal(rows[1].occurredAt, null);
});

test("rejects foreign cursors, changed filters, repeated cursors and mismatched account rows", async () => {
  const badPages = [
    { ...firstPage, next: "https://outside.invalid/?after=malicious" },
    { ...firstPage, next: `?accountId=${card.externalAccountId}&after=wrong` },
    { ...firstPage, next: `${firstPage.next}&dateFrom=2026-12-01` },
    { ...firstPage, results: [] },
    { ...firstPage, results: [{ ...firstPage.results[0], accountId: card.externalAccountId }] },
  ];
  for (const page of badPages) {
    const { client, calls } = mockClient(url => url.pathname === "/auth" ? Response.json({ apiKey: "test" }) : Response.json(page));
    await assert.rejects(client.listTransactions(credentials, bank, range), { code: "invalid_response" });
    assert.ok(calls.length <= 3);
  }
});

test("uses exact JSON decimals and rejects sub-cent and sign discrepancies", async () => {
  for (const [amount, expected] of [["9.223372036854775807e16", "9223372036854775807"], ["0.01", "1"], ["1.00000000000000001", null], ["-1.5", null]]) {
    const raw = JSON.stringify({ next: null, results: [{ ...firstPage.results[0], amount: "placeholder" }] }).replace('"placeholder"', amount!);
    const { client } = mockClient(url => url.pathname === "/auth" ? Response.json({ apiKey: "test" }) : new Response(raw));
    const load = client.listTransactions(credentials, bank, range);
    if (expected === null) await assert.rejects(load, { code: "invalid_response" });
    else assert.equal((await load)[0].amountMinor, expected);
  }
});

test("keeps authentication material and upstream response bodies out of errors", async () => {
  const { client, calls } = mockClient(url => {
    if (url.pathname === "/auth") return Response.json({ apiKey: "test" });
    return new Response("request contains a private upstream value", { status: 429, headers: { "Retry-After": "60" } });
  });
  await assert.rejects(client.getItem(credentials, items[0].id), (error: unknown) => {
    assert.ok(error instanceof PluggyClientError);
    assert.equal(error.code, "rate_limited");
    assert.equal(error.retryAfterMs, 60_000);
    assert.doesNotMatch(JSON.stringify(error) + error.message, /private upstream value|credentials/);
    return true;
  });
  assert.equal(calls.length, 2);
});
