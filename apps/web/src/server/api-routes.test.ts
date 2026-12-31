import assert from "node:assert/strict";
import test from "node:test";
import { DomainError } from "@finance/domain";
import { openApi, setForTest, type Send } from "./test-api";
import { financeRevision } from "./finance-events";
import { testAccess } from "./test-runtime";

const period = "from=2026-10-01&to=2026-10-31", missing = "45b69850-aded-442f-a8b9-00000000000b";
const entered = { occurredOn: "2026-10-05", description: "Lançamento" };
const cardSettings = { creditLimitMinor: "500000", closingDay: 20, dueDay: 28, billingTimezone: "America/Sao_Paulo", billingMode: "manual" };

/** Posts and returns the saved data, failing with the answer when the status is not the expected one. */
function writer({ post }: ReturnType<typeof openApi>, options?: Send) {
  return async (path: string, body: unknown, status = 201) => {
    const answer = await post(path, body, options);
    assert.equal(answer.status, status, `${path}: ${answer.text}`);
    return answer.body.data;
  };
}

async function openAccounts(write: ReturnType<typeof writer>) {
  const { id: institutionId } = await write("institutions", { name: "Banco" });
  const account = async (type: string, values: object = {}) =>
    (await write("accounts", { name: type, type, currency: "BRL", openingBalanceMinor: "100000", openingDate: "2026-01-01", institutionId, ...values })).id as string;
  return {
    institutionId, account, bank: await account("checking"), savings: await account("savings"),
    card: await account("credit_card", { openingBalanceMinor: "0", cardSettings }), broker: await account("investment"),
    food: (await write("categories", { name: "Mercado", type: "expense", parentId: null })).id as string,
    salary: (await write("categories", { name: "Salário", type: "income", parentId: null })).id as string,
  };
}

test("um mês inteiro pela API chega às contas, faturas e relatórios", async t => {
  const api = openApi(t), write = writer(api), { bank, savings, card, food, salary } = await openAccounts(write);
  const split = (amountMinor: string) => [{ categoryId: food, amountMinor }];
  const income = await write("transactions/income", { ...entered, accountId: bank, amountMinor: "50000", categoryId: salary });
  assert.deepEqual([income.replayed, income.value.kind, income.value.entries[0].amountMinor], [false, "income", "50000"]);
  const expense = await write("transactions/expense", { ...entered, accountId: bank, amountMinor: "3000", paymentMethod: "pix", allocations: split("3000") });
  await write("transactions/refund", { ...entered, originalTransactionId: expense.value.id, accountId: bank, amountMinor: "1000" });
  await write("transactions/transfer", { ...entered, fromAccountId: bank, toAccountId: savings, amountMinor: "20000" });
  await write("transactions/cashback", { ...entered, accountId: bank, amountMinor: "50", categoryId: salary });
  const purchase = await write("transactions/credit-purchase", { ...entered, cardAccountId: card, totalAmountMinor: "10000", installmentCount: 3, allocations: split("10000") });
  assert.deepEqual(purchase.value.items.map((item: { amountMinor: string }) => item.amountMinor), ["3333", "3333", "3334"]);
  const { statementId } = purchase.value.items[0];
  await write("categories", { name: "Ajuste de fatura", type: "expense", parentId: null }); // Seeded by a migration in PostgreSQL.
  await write("statements/adjustment", { ...entered, cardAccountId: card, statementId, amountMinor: "67", confirmsUnrecordedDebt: true });
  assert.equal((await write("statements/close", { statementId }, 200)).value.status, "closed");
  assert.equal((await write("statements/payment", { ...entered, occurredOn: "2026-10-28", statementId, fromAccountId: bank, amountMinor: "3400" })).value.payment.amountMinor, "3400");
  const plan = async () => (await write("expense-forecasts", { accountId: bank, expectedOn: "2026-10-30", amountMinor: "700", categoryId: food, description: "Conta" })).value.id as string;
  const realized = await write(`expense-forecasts/${await plan()}/realize`, { occurredOn: "2026-10-30", paymentMethod: "debit" });
  assert.deepEqual([realized.value.forecast.status, realized.value.transaction.entries[0].amountMinor], ["realized", "-700"]);
  assert.equal((await write(`expense-forecasts/${await plan()}/cancel`, {}, 200)).value.status, "cancelled");

  const read = async (path: string) => { const { status, body, text } = await api.get(path); assert.equal(status, 200, `${path}: ${text}`); return body.data; };
  const balances = Object.fromEntries((await read("accounts")).map((row: { id: string; balanceMinor: string }) => [row.id, row.balanceMinor]));
  assert.deepEqual([balances[bank], balances[savings], balances[card]], [String(100000 + 50000 - 3000 + 1000 - 20000 + 50 - 3400 - 700), "120000", String(3400 - 10067)]);
  const [statement] = await read(`statements?${period}`);
  assert.deepEqual([statement.id, statement.status, statement.remainingMinor], [statementId, "paid", "0"]);
  assert.deepEqual((await read(`reports/categories?${period}`)).map((row: { categoryName: string; incomeMinor: string; expenseMinor: string }) => [row.categoryName, row.incomeMinor, row.expenseMinor]).sort(), [
    ["Ajuste de fatura", "0", "67"], ["Mercado", "0", String(3000 - 1000 + 10000 + 700)], ["Salário", "50050", "0"],
  ]);
  assert.deepEqual((await read(`expense-forecasts?${period}&currency=BRL`)).map((row: { status: string }) => row.status).sort(), ["cancelled", "realized"]);
  assert.equal((await read(`cards/settings?accountId=${card}`)).creditLimitMinor, "500000");
  await write("cards/configuration", { ...cardSettings, accountId: card, creditLimitMinor: null, dueDay: 27 }, 200);
  const configured = await read(`cards/settings?accountId=${card}`);
  assert.deepEqual([configured.creditLimitMinor, configured.dueDay], [null, 27]);
  // The remaining reads must answer with real data in the published contract.
  const seriesFrom = "seriesFrom=2026-05-01", trendsFrom = "trendsFrom=2026-05-01";
  for (const path of ["institutions", "categories", `transactions?${period}`, `workspace?${period}&includeTransactions=true`, `overview?${period}&includeTransactions=true`, "overview",
    `reports/summary?${period}`, `reports/spending?${period}`, `reports/trends?${period}`, `reports/daily-spending?${period}`, `reports/monthly-series?${period}`,
    `reports/dashboard?${period}&${seriesFrom}`, `reports/details?${period}&${trendsFrom}`]) assert.ok(await read(path), path);
});

for (const [client, source, actor] of [["web", "manual", "owner"], ["mcp", "hermes", "hermes"]] as const) {
  test(`a autoria vem da credencial usada, não do corpo: ${client}`, async t => {
    const api = openApi(t), write = writer(api, { as: client }), { repository } = api, { institutionId, bank, broker, food } = await openAccounts(write);
    const forged = { actor: "forged", source: client === "web" ? "hermes" : "manual" };
    const expense = (await write("transactions/expense", { ...entered, accountId: bank, amountMinor: "100", paymentMethod: "pix", allocations: [{ categoryId: food, amountMinor: "100" }] })).value;
    const corrected = (await write("transactions/correct", { transactionId: expense.id, reason: "Ajuste", metadata: { description: "Corrigido" }, ...forged }, 200)).value;
    assert.equal(corrected.description, "Corrigido");
    const replacement = { ...entered, kind: "income", accountId: bank, amountMinor: "80", categoryId: null };
    const reversed = (await write("transactions/reverse", { transactionId: expense.id, occurredOn: "2026-10-06", reason: "Engano", replacement, ...forged })).value;
    assert.equal(reversed.replacement.entries[0].amountMinor, "80");
    assert.deepEqual([reversed.replacement.source, reversed.reversal.source], [source, source]);
    assert.equal(repository.revisions.length >= 2, true);
    for (const revision of repository.revisions) assert.deepEqual([revision.actor, revision.source], [actor, source]);

    const position = { accountId: broker, referenceOn: "2026-02-01", cashMinor: "100000", byCategory: { stocks: "5000" }, purpose: { reserveByCategory: {} } };
    const { id: expectedPositionId } = await write("investments/positions", position);
    assert.equal((await api.post("investments/positions", { ...position, ...forged }, { as: client })).status, 400);
    await write("investments/positions/reclassify", { accountId: broker, referenceOn: "2026-02-01", expectedPositionId, category: "stocks", fromPurpose: "strategic", toPurpose: "reserve", amountMinor: "2000" });
    await write("investments/reserve", { version: null, goalMinor: "1000", essentialCategoryIds: [food] });
    const { id: assetId } = await write("investments/assets", { name: "Ação", type: "ON", category: "stocks" });
    const other = await write("accounts", { name: "Outra", type: "investment", currency: "BRL", openingBalanceMinor: "10000", openingDate: "2026-01-01", institutionId });
    const lot = { accountId: other.id, version: 0, on: "2026-02-01", reference: "Nota", action: { kind: "buy", assetId, purpose: "strategic", contractedOn: "2026-02-01", quantity: "1", amountMinor: "5000", feeMinor: "0", liquidity: "D+2", immediate: false } };
    assert.equal((await write("investments/lots/preview", lot, 200)).cashMinor, "-5000");
    assert.equal(repository.events.length, 0);
    await write("investments/lots", lot);
    assert.deepEqual(repository.events.map(row => row.source), [source]);
    assert.deepEqual([...new Set(repository.positions.map(row => row.source))], [source]);
    assert.equal((await api.get(`investments/lots?accountId=${other.id}`, { as: client })).body.data.cashMinor, "5000");
    assert.equal((await api.get("investments/assets", { as: client })).body.data[0].id, assetId);
    assert.equal((await api.get(`investments/positions?accountId=${broker}`, { as: client })).body.data[0].purpose.reserveByCategory.stocks, "2000");
  });
}

test("repetir a chave devolve o mesmo registro e mudar o conteúdo é conflito", async t => {
  const api = openApi(t), { bank } = await openAccounts(writer(api));
  const body = { ...entered, accountId: bank, amountMinor: "2500", categoryId: null };
  const [first, replay] = [await api.post("transactions/income", body, { key: "same" }), await api.post("transactions/income", body, { key: " same " })];
  assert.deepEqual([first.body.data.replayed, replay.body.data.replayed, replay.body.data.value.id], [false, true, first.body.data.value.id]);
  const conflict = await api.post("transactions/income", { ...body, amountMinor: "1" }, { key: "same" });
  assert.deepEqual([conflict.status, conflict.body.error.code], [409, "IDEMPOTENCY_CONFLICT"]);
  assert.equal(api.repository.transactions.size, 1);
});

test("a API recusa acesso, formato e conteúdo inválidos com o status certo e sem gravar", async t => {
  const api = openApi(t), { bank, card } = await openAccounts(writer(api));
  const income = { ...entered, accountId: bank, amountMinor: "2500", categoryId: null }, revision = financeRevision(testAccess.spaceId);
  const cases: Array<[label: string, status: number, code: string, path: string, body: unknown, options?: Send]> = [
    ["sem sessão", 401, "UNAUTHENTICATED", "transactions/income", income, { as: "anonymous" }],
    ["credencial MCP errada", 401, "UNAUTHENTICATED", "transactions/income", income, { as: "anonymous", headers: { authorization: `Bearer ${"x".repeat(42)}` } }],
    ["outra origem", 403, "CSRF_REJECTED", "transactions/income", income, { headers: { origin: "https://evil.test" } }],
    ["sem token CSRF", 403, "CSRF_REJECTED", "transactions/income", income, { headers: { "x-csrf-token": "" } }],
    ["JSON inválido", 400, "INVALID_JSON", "transactions/income", "{"],
    ["corpo grande", 413, "PAYLOAD_TOO_LARGE", "transactions/income", { ...income, notes: "x".repeat(65_536) }],
    ["sem chave", 400, "IDEMPOTENCY_KEY_REQUIRED", "transactions/income", income, { key: "" }],
    ["chave longa", 400, "IDEMPOTENCY_KEY_REQUIRED", "transactions/income", income, { key: "k".repeat(201) }],
    ["rota desconhecida", 404, "NOT_FOUND", "transactions/unknown", income],
    ["conta inexistente", 404, "NOT_FOUND", "transactions/income", { ...income, accountId: missing }],
    ["regra do domínio", 422, "INVALID_ACCOUNT_TYPE", "transactions/income", { ...income, accountId: card }],
    ["outra moeda", 400, "VALIDATION_ERROR", "accounts", { name: "Euro", type: "checking", currency: "EUR", openingBalanceMinor: "0", openingDate: "2026-01-01", institutionId: null }],
    ["saldo inicial fracionado", 400, "VALIDATION_ERROR", "accounts/opening-balance", { accountId: bank, expectedOpeningBalanceMinor: "100000", openingBalanceMinor: "1.2", reason: "Ajuste" }],
    ["saldo inicial desatualizado", 409, "CONFLICT", "accounts/opening-balance", { accountId: bank, expectedOpeningBalanceMinor: "1", openingBalanceMinor: "2", reason: "Ajuste" }],
    ["previsão com id inválido", 400, "VALIDATION_ERROR", "expense-forecasts/abc/cancel", {}],
    ["cancelamento sem objeto", 400, "VALIDATION_ERROR", `expense-forecasts/${missing}/cancel`, "[]"],
    ["previsão inexistente", 404, "NOT_FOUND", `expense-forecasts/${missing}/cancel`, {}],
    ...["institutions", "accounts", "categories", "cards/configuration", "transactions/preview", "transactions/income", "transactions/expense", "transactions/transfer", "transactions/credit-purchase",
      "transactions/cashback", "transactions/refund", "transactions/correct", "transactions/reverse", "statements/opening-debt", "statements/adjustment", "statements/payment", "statements/close",
      "expense-forecasts", `expense-forecasts/${missing}/realize`, "investments/assets", "investments/lots", "investments/lots/preview", "investments/positions", "investments/positions/reclassify", "investments/reserve",
    ].map(path => ["corpo vazio", 400, "VALIDATION_ERROR", path, {}] as [string, number, string, string, unknown]),
  ];
  for (const [label, status, code, path, body, options] of cases) {
    const answer = await api.post(path, body, options);
    assert.deepEqual([answer.status, answer.body.error.code], [status, code], `${label} em ${path}: ${answer.text}`);
  }
  assert.equal(api.repository.transactions.size, 0);
  assert.equal(financeRevision(testAccess.spaceId), revision, "recusas não avisam as telas");
  assert.equal((await api.post("transactions/preview", { ...income, operation: "income" }, { key: "" })).status, 200);
  assert.equal(api.repository.transactions.size, 0, "a prévia não grava");
});

test("consultas recusam parâmetros inválidos antes de ler dados", async t => {
  const api = openApi(t, { service: {} });
  const invalid = [
    "cards/settings", "cards/settings?accountId=cartao", "investments/lots", "investments/positions?accountId=x",
    ...["transactions", "statements", "expense-forecasts", "workspace", "reports/spending", "reports/categories", "reports/trends", "reports/daily-spending", "reports/monthly-series", "reports/summary"]
      .flatMap(path => [`${path}?from=nope&to=2026-10-31`, `${path}?from=2026-10-31&to=2026-10-01`]),
    ...["accountId=conta", "categoryId=", "search=%20", `search=${"a".repeat(101)}`, "limit=0", "limit=1.5"].map(query => `transactions?${period}&${query}`),
    ...["includePending=yes", "includeOpeningDebtTargets=yes"].map(query => `statements?${period}&${query}`),
    ...["includePending=yes", "currency=EUR"].map(query => `expense-forecasts?${period}&${query}`),
    ...["latestTransactions=0", "latestTransactions=501", "includeTransactions=yes", "statementsTo=2028-13-01"].map(query => `workspace?${period}&${query}`),
    ...["", "seriesFrom=2026-11-01", "seriesFrom=2026-05-01&cycleStartDay=32"].map(query => `reports/dashboard?${period}&${query}`),
    ...["trendsFrom=2020-01-01", "trendsFrom=2026-05-01&previousFrom=2026-09-01", "trendsFrom=2026-05-01&previousFrom=2026-10-01&previousTo=2026-10-05"].map(query => `reports/details?${period}&${query}`),
    `reports/spending?${period}&accountId=x`, `reports/monthly-series?${period}&cycleStartDay=0`, `overview?${period}&includeTransactions=yes`, "overview?from=2026-10-01", "reports/trends?from=2024-01-01&to=2026-10-31",
  ];
  for (const path of invalid) {
    const { status, body } = await api.get(path);
    assert.deepEqual([status, body.error.code], [400, "VALIDATION_ERROR"], path);
  }
  assert.equal((await api.get("unknown")).status, 404);
  assert.equal((await api.get("accounts", { as: "anonymous" })).status, 401);
});

test("cada consulta repassa os filtros ao domínio em uma única chamada", async t => {
  const from = "2026-10-01", to = "2026-10-31", accountId = missing;
  const summary = { from, to, balancesByCurrency: {}, incomeMinorByCurrency: {}, expenseMinorByCurrency: {} };
  const empty = { accounts: [], categories: [], institutions: [], transactions: [], statements: [], forecasts: [] };
  const calls: unknown[][] = [];
  const answers = {
    workspaceReferences: empty, dashboardReport: { summary, categories: [], series: [] }, reportDetails: { trends: [], days: [], previous: null },
    financialOverview: { ...empty, summary, series: [] }, transactionHistory: [], spendingReport: { categories: [], paymentMethods: [] }, statementDetails: [], listExpenseForecasts: [], monthlySeries: [],
  };
  const api = openApi(t, { service: Object.fromEntries(Object.entries(answers).map(([name, data]) => [name, async (...input: unknown[]) => { calls.push([name, ...input]); return data; }])) });
  const statements = { from, to, includePending: true, includeOpeningDebtTargets: true }, forecasts = { from, to };
  for (const [path, query, ...expected] of [
    ["workspace", "", "workspaceReferences", { transactions: undefined, statements, forecasts }],
    ["workspace", "latestTransactions=8", "workspaceReferences", { transactions: { latest: 8 }, statements, forecasts }],
    ["workspace", "includeTransactions=true&statementsTo=2028-12-31", "workspaceReferences", { transactions: { from, to }, statements: { ...statements, to: "2028-12-31" }, forecasts }],
    ["reports/dashboard", "seriesFrom=2026-05-01&cycleStartDay=11", "dashboardReport", { from, to, seriesFrom: "2026-05-01", cycleStartDay: 11 }],
    ["reports/details", "trendsFrom=2026-05-01", "reportDetails", { from, to, trendsFrom: "2026-05-01" }],
    ["reports/details", "trendsFrom=2026-05-01&previousFrom=2026-09-01&previousTo=2026-09-30", "reportDetails", { from, to, trendsFrom: "2026-05-01", previous: { from: "2026-09-01", to: "2026-09-30" } }],
    ["overview", "", "financialOverview", from, to, { includeTransactions: false, cycleStartDay: undefined }],
    ["overview", "includeTransactions=true&cycleStartDay=5", "financialOverview", from, to, { includeTransactions: true, cycleStartDay: 5 }],
    ["transactions", "", "transactionHistory", from, to, {}],
    ["transactions", `accountId=${accountId}&search=${encodeURIComponent(" pão ")}&limit=20`, "transactionHistory", from, to, { accountId, search: "pão", limit: 20 }],
    ["reports/spending", "", "spendingReport", from, to, undefined],
    ["reports/spending", `accountId=${accountId}`, "spendingReport", from, to, accountId],
    ["statements", "", "statementDetails", { ...statements, includePending: false, includeOpeningDebtTargets: false }],
    ["statements", "includePending=true&includeOpeningDebtTargets=true", "statementDetails", statements],
    ["expense-forecasts", "", "listExpenseForecasts", from, to, undefined, false],
    ["expense-forecasts", "currency=BRL&includePending=true", "listExpenseForecasts", from, to, "BRL", true],
    ["reports/monthly-series", "", "monthlySeries", from, to],
    ["reports/monthly-series", "cycleStartDay=11", "monthlySeries", from, to, 11],
  ] as Array<[string, string, ...unknown[]]>) {
    calls.length = 0;
    const answer = await api.get(`${path}?${period}&${query}`, { as: "mcp" });
    assert.equal(answer.status, 200, `${path}?${query}: ${answer.text}`);
    assert.deepEqual(calls, [expected], `${path}?${query}`);
  }

  // Without dates, the overview follows the cycle or the calendar month that the panel shows.
  t.mock.timers.enable({ apis: ["Date"], now: new Date("2026-10-05T12:00:00Z") });
  await api.get("overview", { as: "mcp" });
  assert.deepEqual(calls.at(-1), ["financialOverview", "2026-09-11", "2026-10-10", { includeTransactions: false, cycleStartDay: 11 }]);
  setForTest(t, globalThis, { marvinAuth: { readDashboardPreferences: async () => ({ cycleStartDay: 11, periodMode: "calendar" }) } });
  await api.get("overview", { as: "mcp" });
  assert.deepEqual(calls.at(-1), ["financialOverview", from, to, { includeTransactions: false, cycleStartDay: undefined }]);
  setForTest(t, globalThis, { marvinAuth: { readDashboardPreferences: async () => null } });
  assert.equal((await api.get("overview", { as: "mcp" })).status, 404);
});

test("falhas inesperadas viram 500 sem detalhes, e erros do domínio passam mesmo vindos de outra cópia do módulo", async t => {
  const income = { ...entered, accountId: missing, amountMinor: "2500", categoryId: null };
  const failure = async (error: unknown) => {
    const { status, text, body } = await openApi(t, { service: { createIncome: async () => { throw error; } } }).post("transactions/income", income);
    assert.doesNotMatch(text, /secret/);
    return [status, body.error.code, body.error.details];
  };
  assert.deepEqual(await failure(new Error("secret connection string")), [500, "INTERNAL_ERROR", undefined]);
  assert.deepEqual(await failure({ code: "23505", message: "secret row" }), [500, "INTERNAL_ERROR", undefined]);
  assert.deepEqual(await failure({ name: "DomainError", code: "CONFLICT", message: "Fatura fechada" }), [409, "CONFLICT", undefined]);
  assert.deepEqual(await failure(new DomainError("NOT_FOUND", "Conta não encontrada", { accountId: missing })), [404, "NOT_FOUND", { accountId: missing }]);

  const api = openApi(t, { auth: { readSession: async () => { throw new Error("secret database down"); } } });
  for (const answer of [await api.get("accounts"), await api.post("transactions/income", income)]) {
    assert.deepEqual([answer.status, answer.body.error.code], [401, "UNAUTHENTICATED"]);
  }
});

test("a tela é avisada depois da gravação, mesmo quando a leitura da resposta falha", async t => {
  const income = { ...entered, accountId: missing, amountMinor: "2500", categoryId: null };
  const revision = financeRevision(testAccess.spaceId);
  const api = openApi(t, { service: { createIncome: async () => ({ value: { id: "1" }, replayed: false }), transactionsById: async () => { throw new Error("read failed"); } } });
  assert.equal((await api.post("transactions/income", income)).status, 500);
  assert.notEqual(financeRevision(testAccess.spaceId), revision);
});
