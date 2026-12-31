import assert from "node:assert/strict";
import { test } from "node:test";
import accountsFixture from "../../../../../../fixtures/pluggy/accounts.json";
import items from "../../../../../../fixtures/pluggy/items.json";
import firstPage from "../../../../../../fixtures/pluggy/transactions-page-1.json";
import lastPage from "../../../../../../fixtures/pluggy/transactions-page-2.json";
import cardPage from "../../../../../../fixtures/pluggy/card-transactions.json";
import { PluggyClient, PluggyClientError, type PluggyAccount } from "./index";
import { normalizeItem, normalizeTransaction, transactionSchema } from "./normalize";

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

test("accepts the connector of any bank, versions cached credentials and refreshes a rejected GET token once", async () => {
  const rotated = { ...credentials, clientSecret: "replacement-secret" };
  let auth = 0;
  const { client } = mockClient((url, init) => {
    if (url.pathname === "/auth") {
      auth++;
      return Response.json({ apiKey: `test-token-${auth}` });
    }
    const key = new Headers(init?.headers).get("X-API-KEY");
    if (key === "test-token-1") return new Response(null, { status: 401 });
    return Response.json(key === "test-token-3" ? { ...items[0], connector: { id: 601, isSandbox: false } } : items[0]);
  });
  assert.equal((await client.getItem(credentials, items[0].id)).status, "active");
  assert.equal((await client.getItem(rotated, items[0].id)).status, "active", "o Passport pode informar o conector do próprio banco");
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
  assert.equal((await load({ id: 612, isSandbox: false }, { NODE_ENV: "production" })).status, "active");
  for (const NODE_ENV of ["production", "development"]) {
    await assert.rejects(load({ id: 612 }, { NODE_ENV }), { code: "unverified_connector" }, "sem a informação, a conexão não é tratada como real");
  }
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
  const { transactions: rows } = await client.listTransactions(credentials, bank, range);
  assert.equal(rows.length, firstPage.results.length + lastPage.results.length);
  assert.deepEqual(rows.slice(0, 2).map(row => [row.bookedOn, row.occurredAt, row.amountMinor]),
    [["2026-11-30", null, "500000"], ["2026-12-01", null, "-12050"]]);
  for (const request of calls.filter(url => url.pathname === "/v2/transactions")) {
    assert.equal(request.searchParams.get("accountId"), bank.externalAccountId);
    assert.equal(request.searchParams.get("dateFrom"), range.from);
    assert.equal(request.searchParams.get("dateTo"), "2027-01-01", "um dia a mais, por causa do fuso");
  }
});

test("keeps original purchase time, provider date, arrival and card signs separate", async () => {
  const { client } = mockClient(url => {
    if (url.pathname === "/auth") return Response.json({ apiKey: "test" });
    return Response.json({ ...cardPage, results: cardPage.results.map((tx, index) => {
      if (index !== 0) return tx;
      return { ...tx, creditCardMetadata: { ...tx.creditCardMetadata, transactionDateTime: "2026-12-01T01:15:00Z", billPostDate: "2026-12-02" } };
    }) });
  });
  const { transactions: rows } = await client.listTransactions(credentials, card, { createdAtFrom: "2026-12-01T12:00:00Z" });
  assert.deepEqual(rows.map(row => [row.kind, row.amountMinor]), [["installment", "-10000"], ["credit_purchase", "-8000"], ["statement_payment", "43120"]]);
  assert.equal(rows[0].bookedOn, cardPage.results[0].date.slice(0, 10), "a mesma data que a API usa no filtro");
  assert.equal(rows[0].occurredOn, "2026-11-30");
  assert.equal(rows[0].occurredAt, "2026-12-01T01:15:00.000Z");
  assert.equal(rows[0].createdAt, "2026-12-04T09:00:00.000Z");
  assert.equal(rows[1].occurredAt, null);
});

test("rejects foreign cursors, repeated cursors and mismatched account rows", async () => {
  const badPages = [
    { ...firstPage, next: "https://outside.invalid/?after=malicious" },
    { ...firstPage, next: `?accountId=${card.externalAccountId}&after=wrong` },
    { ...firstPage, results: [] },
    { ...firstPage, results: [{ ...firstPage.results[0], accountId: card.externalAccountId }] },
  ];
  for (const page of badPages) {
    const { client, calls } = mockClient(url => url.pathname === "/auth" ? Response.json({ apiKey: "test" }) : Response.json(page));
    await assert.rejects(client.listTransactions(credentials, bank, range), { code: "invalid_response" });
    assert.ok(calls.length <= 3);
  }
});

test("uses exact JSON decimals and sets aside only the rows with sub-cent or sign discrepancies", async () => {
  for (const [amount, expected] of [["9.223372036854775807e16", "9223372036854775807"], ["0.01", "1"], ["1.00000000000000001", null], ["-1.5", null]]) {
    const raw = JSON.stringify({ next: null, results: [{ ...firstPage.results[0], amount: "placeholder" }] }).replace('"placeholder"', amount!);
    const { client } = mockClient(url => url.pathname === "/auth" ? Response.json({ apiKey: "test" }) : new Response(raw));
    const load = client.listTransactions(credentials, bank, range);
    const { transactions, rejected } = await load;
    assert.deepEqual([transactions.map(row => row.amountMinor), rejected.map(row => row.id)], expected === null ? [[], [firstPage.results[0].id]] : [[expected], []]);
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

test("only movements whose meaning is certain become income or expense, and a bill payment never does", () => {
  const kind = (account: PluggyAccount, type: "DEBIT" | "CREDIT", change: object = {}) => {
    const amount = (type === "DEBIT") === (account.type === "credit_card") ? "10" : "-10";
    return normalizeTransaction(transactionSchema.parse({ ...cardPage.results[1], accountId: account.externalAccountId, type, amount, ...change }), account, now()).kind;
  };
  const operation = (operationType: string, change: object = {}) => ({ operationType, ...change });
  const cases: Array<[PluggyAccount, "DEBIT" | "CREDIT", object, string]> = [
    [bank, "DEBIT", operation("PAGAMENTO_FATURA"), "statement_payment"], [bank, "CREDIT", operation("PAGAMENTO_FATURA"), "unknown"], [bank, "DEBIT", operation("PAGAMENTO"), "unknown"],
    [bank, "CREDIT", operation("ESTORNO"), "refund"], [bank, "DEBIT", operation("ESTORNO"), "unknown"],
    [bank, "DEBIT", operation("TRANSFERENCIA_MESMA_INSTITUICAO"), "unknown"], [bank, "CREDIT", operation("FOLHA_PAGAMENTO"), "income"], [bank, "CREDIT", operation("PORTABILIDADE_SALARIO"), "income"],
    [bank, "DEBIT", operation("FOLHA_PAGAMENTO"), "unknown"], [bank, "DEBIT", operation("CARTAO"), "expense"], [bank, "DEBIT", operation("PACOTE_TARIFA_SERVICOS"), "expense"],
    [bank, "DEBIT", operation("TARIFA_SERVICOS_AVULSOS"), "expense"], [bank, "CREDIT", operation("CARTAO"), "unknown"], [bank, "DEBIT", operation("CARTAO", { status: "PENDING" }), "unknown"],
    [bank, "CREDIT", operation("PIX"), "unknown"], [bank, "DEBIT", {}, "unknown"],
    [card, "CREDIT", operation("PAGAMENTO_FATURA"), "statement_payment"], [card, "CREDIT", operation("PAGAMENTO"), "statement_payment"], [card, "DEBIT", operation("PAGAMENTO"), "unknown"],
    [card, "CREDIT", operation("ESTORNO"), "refund"], [card, "CREDIT", {}, "unknown"], [card, "DEBIT", {}, "credit_purchase"], [card, "DEBIT", operation("OUTROS"), "credit_purchase"],
    [card, "DEBIT", operation("SAQUE"), "unknown"], [card, "DEBIT", operation("SAQUE", { creditCardMetadata: { paymentType: "SINGLE" } }), "credit_purchase"],
    [card, "DEBIT", { creditCardMetadata: { paymentType: "INSTALLMENT" } }, "installment"], [card, "DEBIT", { creditCardMetadata: { totalInstallments: 2 } }, "installment"],
    [card, "DEBIT", { creditCardMetadata: { installmentNumber: 2 } }, "installment"], [card, "DEBIT", { creditCardMetadata: { totalInstallments: 1, installmentNumber: 1 } }, "credit_purchase"],
  ];
  for (const [account, type, change, expected] of cases) assert.equal(kind(account, type, change), expected, `${account.type} ${type} ${JSON.stringify(change)}`);
});

test("a connection is only active when complete and updated, and expires with its consent", () => {
  const updated = { ...items[0], status: "UPDATED", executionStatus: "SUCCESS", hasResourcesPendingAuthorization: false, consentExpiresAt: null, lastUpdatedAt: "2026-12-04T09:00:00Z" };
  const read = (change: object) => { const { status, partial } = normalizeItem({ ...updated, ...change } as Parameters<typeof normalizeItem>[0], now()); return [status, partial]; };
  assert.deepEqual(read({}), ["active", false]);
  assert.deepEqual(read({ hasResourcesPendingAuthorization: true }), ["attention", true]);
  assert.deepEqual(read({ executionStatus: "PARTIAL_SUCCESS" }), ["attention", true]);
  assert.deepEqual(read({ status: "UPDATING" }), ["attention", false]);
  assert.deepEqual(read({ status: "OUTDATED" }), ["attention", false], "ainda há dados da última coleta");
  assert.deepEqual(read({ status: "OUTDATED", lastUpdatedAt: null }), ["unavailable", false]);
  assert.deepEqual(read({ status: "LOGIN_ERROR" }), ["unavailable", false]);
  for (const code of ["EXPIRED", "REVOKED", "NOT_GRANTED"]) assert.deepEqual(read({ status: "LOGIN_ERROR", executionStatus: `USER_AUTHORIZATION_${code}` }), ["expired", false]);
  assert.deepEqual(read({ consentExpiresAt: "2026-12-05T08:00:00Z" }), ["expired", false], "vence no próprio instante");
  assert.deepEqual(read({ consentExpiresAt: "2026-12-05T08:00:01Z" }), ["active", false]);
});

test("one unusual account or movement never hides the others", async () => {
  const [row] = firstPage.results, [account] = accountsFixture.results;
  const other = (id: string, change: object) => ({ ...row, id: `45b69850-aded-442f-a8b9-${id.padStart(12, "0")}`, ...change });
  const { client } = mockClient(url => {
    if (url.pathname === "/auth") return Response.json({ apiKey: "test" });
    if (url.pathname === "/accounts") return Response.json({ page: 1, totalPages: 1, results: [account, { ...account, id: card.externalAccountId, currencyCode: "USD" }] });
    return Response.json({ next: null, results: [
      row, other("1", { description: "x".repeat(900), merchant: { name: 5 } }), other("2", { description: null, status: null }),
      other("3", { currencyCode: "USD", amountInAccountCurrency: null }), other("4", { currencyCode: "USD", amountInAccountCurrency: 10.005 }),
    ] });
  });
  assert.deepEqual((await client.listAccounts(credentials, items[0].id)).map(row => row.externalAccountId), [bank.externalAccountId]);
  const { transactions, rejected } = await client.listTransactions(credentials, bank, range);
  const [normal] = transactions;
  assert.deepEqual([transactions.length, rejected], [4, [{ id: other("3", {}).id, bookedOn: normal!.bookedOn, description: normal!.description }]]);
  assert.deepEqual([transactions[1]!.description.length, transactions[2]!.description, transactions[2]!.status, transactions[3]!.amountMinor], [500, "Movimento sem descrição", "unknown", "1001"]);
});

test("a card purchase in an open bill already happened, and a future one has not", () => {
  const read = (account: PluggyAccount, date: string, change: object = {}) => {
    const { status, bookedOn, occurredOn } = normalizeTransaction(transactionSchema.parse({ ...cardPage.results[1], accountId: account.externalAccountId, creditCardMetadata: null,
      type: "DEBIT", amount: account.type === "bank" ? "-10" : "10", status: "PENDING", date, ...change }), account, now());
    return [status, bookedOn, occurredOn];
  };
  assert.deepEqual(read(card, "2026-12-04T15:00:00Z"), ["open_bill", "2026-12-04", "2026-12-04"]);
  assert.deepEqual(read(card, "2026-12-20T15:00:00Z", { creditCardMetadata: { installmentNumber: 2, totalInstallments: 3 } }), ["pending", "2026-12-20", null]);
  assert.deepEqual(read(bank, "2026-12-04T15:00:00Z")[0], "pending", "na conta corrente, pendente é agendado ou bloqueado");
});
