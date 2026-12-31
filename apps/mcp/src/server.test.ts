import assert from "node:assert/strict";
import { createServer } from "node:http";
import test, { type TestContext } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { WebApiClient } from "./api-client.js";
import { createMcpApp, serverVersion } from "./server.js";

const token = "hermes-secret-that-is-at-least-32-bytes-long";
const apiToken = "api-secret-that-is-distinct-and-long-enough";
const scopedToken = "pluggy-hermes-token-with-at-least-32-bytes";
const scopedApiToken = "pluggy-api-token-with-at-least-32-bytes";
const id = "fc67c6e4-714a-4cc6-9a44-577b50a98456", accountId = "3b68c5e8-e4b7-43f1-8ce8-e8d16a0cba54";
const period = { from: "2026-10-01", to: "2026-10-31" };

const movement = {
  id, kind: "expense", occurredOn: "2026-10-01", postedOn: null, description: "Lanche", counterpartyName: null, notes: null, reviewStatus: "confirmed",
  paymentMethod: "debit", relatedTransactionId: null, source: "hermes", entries: [], allocations: [], revisions: [], reversalOfTransactionId: null, reversedByTransactionIds: [],
};
const forecast = {
  id, accountId, expectedOn: "2026-10-10", amountMinor: "2500", categoryId: null, description: "Lanche", currency: "BRL",
  status: "projected", realizedTransactionId: null, createdAt: "2026-10-01T12:00:00.000Z",
};
const settings = { accountId, creditLimitMinor: "500000", closingDay: 20, dueDay: 28, billingTimezone: "America/Sao_Paulo", billingMode: "manual" };
const account = { id: accountId, institutionId: null, name: "Cartão", type: "credit_card", currency: "BRL", openingBalanceMinor: "-8000", openingDate: "2026-01-01", isArchived: false, balanceMinor: "-10000", hasUnallocatedOpeningDebt: true };
const statement = { id, cardAccountId: accountId, cardAccountName: "Cartão", closingOn: "2026-10-20", dueOn: "2026-10-28", status: "open", openingDebtMinor: null, billedMinor: "300", paidMinor: "0", remainingMinor: "300", creditBalanceMinor: "0" };
const summary = { ...period, balancesByCurrency: { BRL: "0" }, incomeMinorByCurrency: { BRL: "0" }, expenseMinorByCurrency: { BRL: "0" } };
const saved = (value: unknown) => ({ value, replayed: false });

/** What the API answers on each path, in the format the MCP server validates. */
const answers: Record<string, unknown> = {
  "GET v1/accounts": [account], "GET v1/cards/settings": settings, "GET v1/institutions": [{ id, name: "Banco", isArchived: false }],
  "GET v1/categories": [{ id, name: "Salário", type: "income", parentId: null, isArchived: false }],
  "GET v1/transactions": [movement], "GET auth/preferences": { cycleStartDay: 11, periodMode: "financial" }, "GET v1/reports/summary": summary,
  "GET v1/reports/monthly-series": [summary], "GET v1/reports/categories": [], "GET v1/reports/spending": { categories: [], paymentMethods: [] },
  "GET v1/statements": [], "GET v1/expense-forecasts": [forecast], "GET v1/investments/assets": [], "GET v1/investments/positions": [],
  "POST v1/investments/lots/preview": { cashMinor: "0", contributionMinor: "0", releasedMinor: "0", grossResultMinor: "0", realizedMinor: "0", allocations: [] },
  "POST v1/transactions/preview": { operation: "income", kind: "income", entries: [], allocations: [] }, "POST v1/cards/configuration": settings,
  "POST v1/transactions/reverse": saved({ reversal: movement, replacement: null }), "POST v1/expense-forecasts": saved(forecast),
  [`POST v1/expense-forecasts/${id}/realize`]: saved({ forecast, transaction: movement }), [`POST v1/expense-forecasts/${id}/cancel`]: saved(forecast),
  "POST v1/statements/payment": saved({ transaction: movement, payment: { id, statementId: id, transferTransactionId: id, amountMinor: "100" } }),
  "POST v1/statements/close": saved({ id, cardAccountId: accountId, cycleStartOn: "2026-09-20", closingOn: "2026-10-20", dueOn: "2026-10-28", status: "closed", openingDebtMinor: null }),
  "POST v1/transactions/credit-purchase": saved({ transaction: movement, plan: { id, purchaseTransactionId: id, totalAmountMinor: "100", installmentCount: 2 }, items: [] }),
};
for (const path of ["accounts", "accounts/opening-balance", "categories", "institutions", "statements/opening-debt", "investments/assets", "investments/lots",
  "investments/positions", "investments/positions/reclassify", "investments/reserve"]) answers[`POST v1/${path}`] = { id };
for (const path of ["transactions/income", "transactions/expense", "transactions/transfer", "transactions/cashback", "transactions/refund", "transactions/correct", "statements/adjustment"]) {
  answers[`POST v1/${path}`] = saved(movement);
}

type Sent = { call: string; query: Record<string, string>; authorization: string | null; key: string | null; body: unknown };

/** Connects a real MCP client over HTTP and records what reaches the API. */
async function connect(t: TestContext, overrides: Record<string, unknown> = {}, path = "/mcp") {
  const sent: Sent[] = [];
  const api = (secret: string) => new WebApiClient("http://web.test/api/", secret, async (input, init) => {
    const url = new URL(String(input)), headers = new Headers(init?.headers), call = `${init?.method} ${url.pathname.replace("/api/", "")}`;
    sent.push({ call, query: Object.fromEntries(url.searchParams), authorization: headers.get("authorization"), key: headers.get("idempotency-key"), body: init?.body ? JSON.parse(String(init.body)) : null });
    const answer = overrides[call] ?? answers[call];
    if (answer instanceof Response) return answer;
    return answer === undefined ? Response.json({ ok: false, error: { code: "NOT_FOUND", message: call } }, { status: 404 }) : Response.json({ ok: true, data: answer });
  });
  const http = createServer(createMcpApp(token, api(apiToken), { token: scopedToken, api: api(scopedApiToken) }));
  await new Promise<void>(resolve => http.listen(0, "127.0.0.1", resolve));
  const { port } = http.address() as { port: number }, url = `http://127.0.0.1:${port}`;
  const client = new Client({ name: "test-hermes", version: "1.0.0" });
  t.after(async () => {
    await client.close().catch(() => undefined);
    await new Promise<void>((resolve, reject) => http.close(error => error ? reject(error) : resolve()));
  });
  await client.connect(new StreamableHTTPClientTransport(new URL(url + path), { requestInit: { headers: { authorization: `Bearer ${path === "/mcp" ? token : scopedToken}` } } }));
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const { isError = false, content } = await client.callTool({ name, arguments: args });
    const { text } = (content as Array<{ text: string }>)[0]!;
    return { isError, text, data: isError ? undefined : JSON.parse(text) };
  };
  return { client, url, sent, call };
}

const entered = { occurredOn: "2026-10-01", description: "Lanche" };
const allocations = [{ categoryId: null, amountMinor: "100" }];
const position = { accountId, referenceOn: "2026-01-31", cashMinor: "0", byCategory: { stocks: "0" }, purpose: { reserveByCategory: { fixed_income: "1696187" } } };
const operation = { accountId, version: 1, on: "2025-01-01", reference: "Extrato", action: {
  kind: "valuation", lotId: id, basis: "market", rate: "7.15", unitPrice: "1020", useForWealth: false, net: false, executable: false,
} };

// [tool, API path, input, whether the server signs the record as coming from Hermes]
const writes: Array<[tool: string, path: string, input: Record<string, unknown>, signed?: boolean]> = [
  ["create_income", "transactions/income", { ...entered, accountId, amountMinor: "100", categoryId: null }, true],
  ["create_expense", "transactions/expense", { ...entered, accountId, amountMinor: "100", paymentMethod: "pix", allocations }, true],
  ["create_transfer", "transactions/transfer", { ...entered, fromAccountId: accountId, toAccountId: id, amountMinor: "100" }, true],
  ["create_credit_purchase", "transactions/credit-purchase", { ...entered, cardAccountId: accountId, totalAmountMinor: "100", installmentCount: 2, allocations }, true],
  ["create_cashback", "transactions/cashback", { ...entered, accountId, amountMinor: "100", categoryId: null }, true],
  ["create_refund", "transactions/refund", { ...entered, originalTransactionId: id, accountId, amountMinor: "100" }, true],
  ["pay_statement", "statements/payment", { ...entered, statementId: id, fromAccountId: accountId, amountMinor: "100" }, true],
  ["adjust_statement", "statements/adjustment", { ...entered, cardAccountId: accountId, amountMinor: "100", confirmsUnrecordedDebt: true }, true],
  ["close_statement", "statements/close", { statementId: id }],
  ["correct_transaction", "transactions/correct", { transactionId: id, reason: "Ajuste", metadata: { description: "Lanche da tarde" } }],
  ["reverse_transaction", "transactions/reverse", { transactionId: id, occurredOn: "2026-10-02", reason: "Duplicado" }],
  ["create_expense_forecast", "expense-forecasts", { accountId, expectedOn: "2026-10-10", amountMinor: "2500", categoryId: null, description: "Lanche" }],
  ["configure_card", "cards/configuration", settings],
  ["correct_opening_balance", "accounts/opening-balance", { accountId, expectedOpeningBalanceMinor: "10000", openingBalanceMinor: "-10000", reason: "Corrigir sinal" }],
  ["allocate_opening_debt", "statements/opening-debt", { cardAccountId: accountId, statementId: id, amountMinor: "8000", confirmsOutstandingDebt: true }],
  ["create_account", "accounts", { name: "Corretora", type: "investment", institutionId: id, currency: "BRL", openingDate: "2026-10-01", openingBalanceMinor: "1000", openingInvestments: { stocks: "12345" } }],
  ["create_institution", "institutions", { name: "Banco" }],
  ["create_category", "categories", { name: "Mercado", type: "expense", parentId: null }],
  ["create_investment_asset", "investments/assets", { name: "CDB", type: "CDB", category: "fixed_income", issuerId: id }],
  ["record_investment_operation", "investments/lots", operation],
  ["record_investment_position", "investments/positions", position],
  ["reclassify_investment_position", "investments/positions/reclassify", { accountId, referenceOn: "2026-01-31", expectedPositionId: null, category: "fixed_income", amountMinor: "1696187", fromPurpose: "strategic", toPurpose: "reserve" }],
  ["configure_emergency_reserve", "investments/reserve", { goalMinor: "4000000", version: null, essentialCategoryIds: [] }],
];

test("cada escrita chega à rota certa com o conteúdo, a chave de idempotência e a origem Hermes", async t => {
  const { client, sent, call } = await connect(t);
  for (const [tool, path, input, signed] of writes) {
    const { isError, text } = await call(tool, { ...input, idempotencyKey: `key-${tool}`, source: "manual", actor: "forged" });
    assert.equal(isError, false, `${tool}: ${text}`);
    const { call: route, key, authorization, body } = sent.at(-1)!;
    assert.deepEqual([route, key, authorization], [`POST v1/${path}`, `key-${tool}`, `Bearer ${apiToken}`], tool);
    const { source, actor, reviewStatus: _defaulted, ...content } = body as Record<string, unknown>;
    assert.deepEqual([source, actor], [signed ? "hermes" : undefined, undefined], tool);
    assert.deepEqual(content, input, tool);
  }
  // These two carry the forecast id in the path.
  await call("realize_expense_forecast", { forecastId: id, idempotencyKey: "realize", occurredOn: "2026-10-10", paymentMethod: "debit" });
  assert.deepEqual([sent.at(-1)!.call, sent.at(-1)!.key, (sent.at(-1)!.body as { source: string }).source], [`POST v1/expense-forecasts/${id}/realize`, "realize", "hermes"]);
  assert.equal((await call("cancel_expense_forecast", { forecastId: id, idempotencyKey: "cancel" })).data.replayed, false);
  assert.deepEqual([sent.at(-1)!.call, sent.at(-1)!.key, sent.at(-1)!.body], [`POST v1/expense-forecasts/${id}/cancel`, "cancel", {}]);

  const covered = new Set([...writes.map(([tool]) => tool), "realize_expense_forecast", "cancel_expense_forecast"]);
  const { tools } = await client.listTools();
  assert.deepEqual(tools.filter(tool => !tool.annotations?.readOnlyHint).map(tool => tool.name).sort(), [...covered].sort(), "toda ferramenta de escrita precisa de um caso acima");
  const before = sent.length;
  for (const [tool, , input] of writes) assert.equal((await call(tool, input)).isError, true, `${tool} sem chave`);
  assert.equal(sent.length, before);
});

test("cada leitura monta a consulta esperada, sem chave de idempotência", async t => {
  const { client, sent, call } = await connect(t, { "GET v1/investments/lots": {
    accountId, version: 0, cashMinor: "0", immediateMinor: "0", lots: [], undisclosed: [], transfers: [], history: [],
  } });
  const text = (value: Record<string, unknown>) => Object.fromEntries(Object.entries(value).map(([key, item]) => [key, String(item)]));
  const reads: Array<[tool: string, path: string, input: Record<string, unknown>, query?: Record<string, unknown>]> = [
    ["get_accounts", "v1/accounts", {}],
    ["get_institutions", "v1/institutions", {}],
    ["get_categories", "v1/categories", {}],
    ["get_dashboard_preferences", "auth/preferences", {}],
    ["get_card_settings", "v1/cards/settings", { accountId }],
    ["get_investment_assets", "v1/investments/assets", {}],
    ["get_investment_lots", "v1/investments/lots", { accountId }],
    ["get_investment_positions", "v1/investments/positions", { accountId }],
    ["get_transactions", "v1/transactions", period],
    ["get_transactions", "v1/transactions", { ...period, accountId, categoryId: id, search: "pão & café", limit: 20 }],
    ["get_monthly_summary", "v1/reports/summary", period],
    ["get_monthly_series", "v1/reports/monthly-series", period],
    ["get_monthly_series", "v1/reports/monthly-series", { ...period, cycleStartDay: 11 }],
    ["get_category_report", "v1/reports/categories", period],
    ["get_spending_report", "v1/reports/spending", period],
    ["get_spending_report", "v1/reports/spending", { ...period, accountId }],
    ["get_statements", "v1/statements", period, { ...period, includePending: false }],
    ["get_statements", "v1/statements", { ...period, includePending: true, includeOpeningDebtTargets: true }],
    ["get_expense_forecasts", "v1/expense-forecasts", period, { ...period, includePending: false }],
    ["get_expense_forecasts", "v1/expense-forecasts", { ...period, currency: "BRL", includePending: true }],
  ];
  for (const [tool, path, input, query = input] of reads) {
    const result = await call(tool, input);
    assert.equal(result.isError, false, `${tool}: ${result.text}`);
    assert.deepEqual(sent.at(-1), { call: `GET ${path}`, query: text(query), authorization: `Bearer ${apiToken}`, key: null, body: null }, tool);
  }
  assert.deepEqual((await call("get_accounts")).data, [account], "saldos e avisos chegam sem alteração");

  // Previews are POST requests that never write, so they carry no key.
  await call("preview_investment_operation", operation);
  assert.deepEqual([sent.at(-1)!.call, sent.at(-1)!.key, sent.at(-1)!.body], ["POST v1/investments/lots/preview", null, operation]);
  await call("preview_transaction", { transaction: { ...entered, operation: "income", accountId, amountMinor: "100", categoryId: null } });
  assert.deepEqual([sent.at(-1)!.call, sent.at(-1)!.key, (sent.at(-1)!.body as { source: string }).source], ["POST v1/transactions/preview", null, "hermes"]);

  const covered = new Set([...reads.map(([tool]) => tool), "preview_investment_operation", "preview_transaction", "get_financial_overview"]);
  const { tools } = await client.listTools();
  assert.deepEqual(tools.filter(tool => tool.annotations?.readOnlyHint).map(tool => tool.name).sort(), [...covered].sort(), "toda ferramenta de leitura precisa de um caso acima");
});

test("a visão geral usa uma única chamada e só traz lançamentos compactos quando pedidos", async t => {
  const overview = { accounts: [], categories: [], series: [], forecasts: [], summary, statements: [statement] };
  const { sent, call } = await connect(t, { "GET v1/overview": overview });
  const { data } = await call("get_financial_overview");
  assert.deepEqual(sent.map(({ call: route, query }) => [route, query]), [["GET v1/overview", {}]]);
  assert.equal(data.statements[0].remainingMinor, "300");
  assert.equal("transactions" in data, false);
  await call("get_financial_overview", { ...period, cycleStartDay: 11 });
  assert.deepEqual(sent.at(-1)!.query, { ...period, cycleStartDay: "11" });
  assert.equal((await call("get_financial_overview", { from: period.from })).isError, true);
  assert.equal(sent.length, 2);

  const complete = await connect(t, { "GET v1/overview": { ...overview, transactions: [movement] } });
  const compact = [{ id, kind: "expense", occurredOn: "2026-10-01", description: "Lanche", paymentMethod: "debit" }];
  assert.deepEqual((await complete.call("get_financial_overview", { includeTransactions: true })).data.transactions, compact);
  assert.deepEqual(complete.sent.at(-1)!.query, { includeTransactions: "true" });
  assert.deepEqual((await complete.call("get_transactions", { ...period, detail: "compact" })).data, compact);
});

test("entrada inválida não chega à API e falhas da API não expõem detalhes privados", async t => {
  const { sent, call } = await connect(t, {
    "GET v1/reports/summary": Response.json({ ok: false, error: { code: "NOT_FOUND", message: "Resumo indisponível" } }, { status: 503 }),
    "GET v1/categories": Response.json([{ secret: "private-row" }]),
    "POST v1/transactions/expense": Response.json({ ok: false, error: { code: "PLUGGY_POSSIBLE_DUPLICATE", message: "Lançamento semelhante.", details: { matches: ["private-match"] } } }, { status: 409 }),
  });
  for (const [tool, input] of [
    ["get_card_settings", { accountId: "cartao" }], ["get_category_report", { from: "2026-13-01", to: "2026-13-31" }], ["get_spending_report", { from: "2026-10-31", to: "2026-10-01" }],
  ] as const) assert.equal((await call(tool, input)).isError, true, tool);
  assert.equal(sent.length, 0);

  assert.deepEqual(await call("get_monthly_summary", period), { isError: true, text: "NOT_FOUND: Resumo indisponível", data: undefined });
  assert.deepEqual(await call("get_categories"), { isError: true, text: "API_ERROR: A API retornou uma resposta inválida", data: undefined });
  const duplicate = await call("create_expense", { ...entered, accountId, amountMinor: "100", paymentMethod: "pix", allocations, idempotencyKey: "duplicate" });
  assert.match(duplicate.text, /^PLUGGY_POSSIBLE_DUPLICATE.*Nada foi gravado.*pela Web/);
  assert.doesNotMatch(duplicate.text, /private-match/);
});

test("o catálogo avisa quais ferramentas alteram registros e descreve campos aninhados sem repetir padrões", async t => {
  const { client } = await connect(t);
  assert.equal(client.getServerVersion()?.version, serverVersion);
  const { tools } = await client.listTools();
  assert.deepEqual((await client.listTools()).tools, tools);
  for (const { name, annotations } of tools) {
    assert.equal(annotations?.readOnlyHint, /^(get|preview)_/.test(name), name);
    assert.equal(annotations?.openWorldHint, false, name);
  }
  assert.deepEqual(tools.filter(tool => tool.annotations?.destructiveHint).map(tool => tool.name).sort(), [
    "allocate_opening_debt", "cancel_expense_forecast", "close_statement", "configure_card", "configure_emergency_reserve", "correct_opening_balance",
    "correct_transaction", "reclassify_investment_position", "record_investment_position", "reverse_transaction",
  ]);
  type Schema = { type?: string; format?: string; pattern?: string; properties?: Record<string, Schema> };
  const properties = (name: string) => (tools.find(tool => tool.name === name)!.inputSchema as Schema).properties!;
  const reserve = properties("record_investment_position").purpose!.properties!.reserveByCategory!.properties!;
  assert.deepEqual(Object.keys(reserve).sort(), ["crypto", "fixed_income", "real_estate_funds", "stocks"]);
  assert.equal(reserve.fixed_income!.type, "string");
  const cardId = properties("get_card_settings").accountId!;
  assert.deepEqual([cardId.format, cardId.pattern], ["uuid", undefined]);
});

test("a porta HTTP separa as credenciais, limita o corpo e só oferece revisão no acesso Pluggy", async t => {
  const { client, url, sent, call } = await connect(t, { "GET v1/pluggy/agent": [] }, "/mcp/pluggy");
  assert.deepEqual(await (await fetch(`${url}/healthz`)).json(), { ok: true, data: { status: "ok", version: serverVersion } });
  const post = (path: string, secret: string | null, body = "{}") => fetch(url + path, { method: "POST", body, headers: {
    accept: "application/json, text/event-stream", "content-type": "application/json", ...(secret && { authorization: `Bearer ${secret}` }),
  } });
  for (const [path, secret] of [["/mcp", null], ["/mcp", scopedToken], ["/mcp", apiToken], ["/mcp/pluggy", token], ["/MCP/Pluggy/", token]] as const) {
    const response = await post(path, secret);
    assert.deepEqual([response.status, response.headers.get("www-authenticate")], [401, "Bearer"], path);
    assert.doesNotMatch(await response.text(), /secret|token/);
  }
  assert.equal((await post("/mcp", token, "{")).status, 400);
  assert.equal((await post("/mcp", token, JSON.stringify({ data: "x".repeat(65_536) }))).status, 413);
  assert.equal(sent.length, 0);

  assert.deepEqual((await client.listTools()).tools.map(tool => tool.name).sort(), ["get_pluggy_pending_reviews", "propose_pluggy_review_context"]);
  assert.equal((await call("get_pluggy_pending_reviews")).isError, false);
  const proposal = { observationId: id, observationVersion: 1, context: "Compra existente" };
  await call("propose_pluggy_review_context", { ...proposal, idempotencyKey: "proposal" });
  assert.deepEqual(sent.map(row => [row.call, row.authorization, row.key, row.body]), [
    ["GET v1/pluggy/agent", `Bearer ${scopedApiToken}`, null, null],
    ["POST v1/pluggy/agent", `Bearer ${scopedApiToken}`, "proposal", proposal],
  ]);

  const api = new WebApiClient("http://web.test/api/", apiToken);
  assert.throws(() => createMcpApp("x".repeat(31), api), /32 bytes/);
  assert.throws(() => createMcpApp(token, api, { token, api }), /distinta/);
  assert.throws(() => createMcpApp(token, api, { token: "x".repeat(31), api }), /32 bytes/);
});
