import assert from "node:assert/strict";
import { createServer as createHttpServer } from "node:http";
import test from "node:test";
import { z } from "zod";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { WebApiClient } from "./api-client.js";
import { createMcpApp, serverVersion } from "./server.js";

const token = "hermes-secret-that-is-at-least-32-bytes-long";
const apiToken = "api-secret-that-is-distinct-and-long-enough";

test("Streamable HTTP exposes typed tools and forwards reads/writes to the authenticated API", async () => {
  const requests: Array<{ url: string; headers: Headers; body: unknown }> = [];
  const api = new WebApiClient("http://web.test/api/", apiToken, async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    const headers = new Headers(init?.headers);
    const body = init?.body ? JSON.parse(String(init.body)) : null;
    requests.push({ url: url.href, headers, body });
    if (url.pathname === "/api/v1/investments/lots/preview") return Response.json({ ok: true, data: {
      cashMinor: "0", contributionMinor: "0", releasedMinor: "0", grossResultMinor: "0", realizedMinor: "0", allocations: [],
    } });
    if (url.pathname === "/api/v1/investments/lots" || url.pathname === "/api/v1/investments/positions" || url.pathname === "/api/v1/investments/positions/reclassify" || url.pathname === "/api/v1/investments/reserve") return Response.json({
      ok: true, data: init?.method === "POST" ? { id: "fc67c6e4-714a-4cc6-9a44-577b50a98456" } : [],
    });
    if (url.pathname === "/api/v1/accounts" && init?.method === "POST") return Response.json({ ok: true, data: { id: "fc67c6e4-714a-4cc6-9a44-577b50a98456" } }, { status: 201 });
    if (url.pathname === "/api/v1/accounts") return Response.json({ ok: true, data: [{
      id: "3b68c5e8-e4b7-43f1-8ce8-e8d16a0cba54", institutionId: null, name: "Corrente", type: "checking",
      currency: "BRL", openingBalanceMinor: "10000", openingDate: "2026-01-01", isArchived: false, balanceMinor: "10000",
    }, {
      id: "66e865b1-4778-4e96-a243-5300a7226f7e", institutionId: null, name: "Cartão", type: "credit_card",
      currency: "BRL", openingBalanceMinor: "-8000", openingDate: "2026-01-01", isArchived: false, balanceMinor: "-10000",
      hasUnallocatedOpeningDebt: true,
    }] });
    if (url.pathname === "/api/v1/accounts/opening-balance") return Response.json({ ok: true, data: { id: body.accountId } });
    if (url.pathname === "/api/v1/statements/opening-debt") return Response.json({ ok: true, data: { id: body.statementId } });
    if (url.pathname === "/api/v1/cards/settings") return Response.json({ ok: true, data: {
      accountId: "3b68c5e8-e4b7-43f1-8ce8-e8d16a0cba54", creditLimitMinor: "500000", closingDay: 20,
      dueDay: 28, billingTimezone: "America/Sao_Paulo", billingMode: "manual",
    } });
    if (url.pathname === "/api/v1/cards/configuration") return Response.json({ ok: true, data: {
      accountId: "3b68c5e8-e4b7-43f1-8ce8-e8d16a0cba54", creditLimitMinor: "600000", closingDay: 21,
      dueDay: 29, billingTimezone: "America/Sao_Paulo", billingMode: "automatic",
    } });
    const historyTransaction = {
      id: "c32a74c0-cbbb-4ecc-9fbb-6d0e902c65b6", kind: "expense", occurredOn: "2026-10-01", postedOn: null,
      description: "Lanche", counterpartyName: null, notes: null, reviewStatus: "confirmed", paymentMethod: "debit",
      relatedTransactionId: null, source: "hermes", entries: [], allocations: [], revisions: [],
      reversalOfTransactionId: null, reversedByTransactionIds: [],
    };
    if (url.pathname === "/api/v1/statements/adjustment") return Response.json({ ok: true, data: { value: historyTransaction, replayed: false } }, { status: 201 });
    const expenseForecast = {
      id: "4e8a0380-a64a-431c-a0b2-8d8f24faab4a", accountId: "3b68c5e8-e4b7-43f1-8ce8-e8d16a0cba54",
      expectedOn: "2026-10-10", amountMinor: "2500", categoryId: null, description: "Lanche", currency: "BRL",
      status: "projected", realizedTransactionId: null, createdAt: "2026-10-01T12:00:00.000Z",
    };
    if (url.pathname === "/api/v1/expense-forecasts" && init?.method !== "POST") return Response.json({ ok: true, data: [expenseForecast] });
    if (url.pathname === "/api/v1/expense-forecasts") return Response.json({ ok: true, data: { value: expenseForecast, replayed: false } }, { status: 201 });
    if (url.pathname.endsWith("/realize")) return Response.json({ ok: true, data: { value: { forecast: { ...expenseForecast, status: "realized", realizedTransactionId: historyTransaction.id }, transaction: historyTransaction }, replayed: false } }, { status: 201 });
    if (url.pathname.endsWith("/cancel")) return Response.json({ ok: true, data: {
      value: { ...expenseForecast, status: "cancelled" }, replayed: headers.get("idempotency-key") === "forecast-cancel-replay-1",
    } });
    if (url.pathname === "/api/v1/transactions/correct") return Response.json({ ok: true, data: { value: { ...historyTransaction, revisions: [{ id: "3f194c10-21d9-4c28-bf03-11bd00eea323", revisionNumber: 1, reason: "Descrição ajustada", actor: "hermes", source: "hermes", createdAt: "2026-10-01T12:00:00.000Z" }] }, replayed: false } });
    if (url.pathname === "/api/v1/transactions/reverse") return Response.json({ ok: true, data: { value: { reversal: { ...historyTransaction, id: "c60ddf53-eef2-48fd-8e55-752b9bb2e262", kind: "adjustment", description: "Reversão: Lanche" }, replacement: null }, replayed: false } }, { status: 201 });
    if (url.pathname === "/api/v1/transactions/income") return Response.json({ ok: true, data: { value: {
      id: "c32a74c0-cbbb-4ecc-9fbb-6d0e902c65b6", kind: "income", occurredOn: "2026-10-01", postedOn: null,
      description: "Salário", counterpartyName: null, notes: null, reviewStatus: "confirmed", paymentMethod: null,
      relatedTransactionId: null, source: "hermes", entries: [], allocations: [],
    }, replayed: false } }, { status: 201 });
    if (url.pathname === "/api/v1/transactions/preview") return Response.json({ ok: true, data: {
      operation: "income", kind: "income", entries: [{ accountId: "3b68c5e8-e4b7-43f1-8ce8-e8d16a0cba54", amountMinor: "10000" }],
      allocations: [{ categoryId: null, amountMinor: "10000" }],
    } });
    if (url.pathname === "/api/v1/categories") return Response.json({ ok: true, data: [{
      id: "e90e4ed7-74e0-43cf-b8cf-b6f155b43093", name: "Salário", type: "income", parentId: null, isArchived: false,
    }] });
    if (url.pathname === "/api/v1/reports/summary") return Response.json({ ok: false, error: { code: "NOT_FOUND", message: "Summary unavailable" } }, { status: 503 });
    if (url.pathname === "/api/v1/reports/monthly-series") return Response.json({ ok: true, data: [{ from: "2026-10-01", to: "2026-10-31", balancesByCurrency: { BRL: "0" }, incomeMinorByCurrency: { BRL: "0" }, expenseMinorByCurrency: { BRL: "0" } }] });
    if (url.pathname === "/api/auth/preferences") return Response.json({ ok: true, data: { cycleStartDay: 11, periodMode: "financial" } });
    if (url.pathname === "/api/v1/transactions") return Response.json({ ok: true, data: [historyTransaction] });
    if (url.pathname === "/api/v1/reports/categories") return Response.json({ ok: true, data: [{ currency: "BRL", categoryId: null, categoryName: null, incomeMinor: "0", expenseMinor: "4200", netMinor: "-4200" }] });
    if (url.pathname === "/api/v1/reports/spending") return Response.json({ ok: true, data: { categories: [], paymentMethods: [{ method: "pix", amountMinor: "4200" }] } });
    if (url.pathname === "/api/v1/transactions/expense") return Response.json({ ok: false, error: { code: "PLUGGY_POSSIBLE_DUPLICATE", message: "Um lançamento semelhante já está vinculado à Pluggy.", details: { matches: [{ transactionId: "private-match" }] } } }, { status: 409 });
    if (url.pathname === "/api/v1/overview") return Response.json({ ok: true, data: {
      accounts: [], categories: [], series: [], forecasts: [],
      summary: { from: url.searchParams.get("from") ?? "2026-10-01", to: url.searchParams.get("to") ?? "2026-10-31", balancesByCurrency: { BRL: "0" }, incomeMinorByCurrency: { BRL: "0" }, expenseMinorByCurrency: { BRL: "0" } },
      statements: [{ id: "1a6ef40c-371d-4ead-a763-b6be838fdd60", cardAccountId: "66e865b1-4778-4e96-a243-5300a7226f7e", cardAccountName: "Cartão", closingOn: "2026-10-20", dueOn: "2026-10-28",
        status: "open", openingDebtMinor: null, billedMinor: "300", paidMinor: "0", remainingMinor: "300", creditBalanceMinor: "0" }],
      ...(url.searchParams.has("includeTransactions") && { transactions: [historyTransaction] }),
    } });
    if (url.pathname === "/api/v1/statements") return Response.json({ ok: true, data: [] });
    if (url.pathname === "/api/v1/statements/payment") return Response.json({ ok: true, data: { value: {
      transaction: {
        id: "c32a74c0-cbbb-4ecc-9fbb-6d0e902c65b6", kind: "transfer", occurredOn: "2026-10-01", postedOn: null,
        description: "Pagamento fatura", counterpartyName: null, notes: null, reviewStatus: "confirmed", paymentMethod: "bank_transfer",
        relatedTransactionId: null, source: "hermes", entries: [], allocations: [],
      },
      payment: { id: "57f79aee-3d05-43c1-aab4-6bc8a208d8a9", statementId: "1a6ef40c-371d-4ead-a763-b6be838fdd60", transferTransactionId: "c32a74c0-cbbb-4ecc-9fbb-6d0e902c65b6", amountMinor: "10000" },
    }, replayed: false } }, { status: 201 });
    return Response.json({ ok: false, error: { code: "NOT_FOUND", message: "Rota não encontrada" } }, { status: 404 });
  });
  const httpServer = createHttpServer(createMcpApp(token, api));
  await new Promise<void>(resolve => httpServer.listen(0, "127.0.0.1", resolve));
  const address = httpServer.address();
  assert.ok(address && typeof address !== "string");
  const transport = new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${address.port}/mcp`), {
    requestInit: { headers: { authorization: `Bearer ${token}` } },
  });
  const client = new Client({ name: "test-hermes", version: "1.0.0" });

  try {
    const health = await fetch(`http://127.0.0.1:${address.port}/healthz`);
    assert.deepEqual(await health.json(), { ok: true, data: { status: "ok", version: serverVersion } });
    const unauthorized = await fetch(`http://127.0.0.1:${address.port}/mcp`, { method: "POST" });
    assert.equal(unauthorized.status, 401);
    assert.doesNotMatch(await unauthorized.text(), /api-secret|hermes-secret/);
    await client.connect(transport);
    const { tools } = await client.listTools();
    const accountId = "fc67c6e4-714a-4cc6-9a44-577b50a98456";
    assert.equal(client.getServerVersion()?.version, serverVersion);
    const properties = (name: string) => tools.find(tool => tool.name === name)!.inputSchema.properties!;
    const purpose = properties("record_investment_position").purpose;
    const fields = z.object({ properties: z.record(z.string(), z.unknown()) });
    const reserveMap = fields.parse(fields.parse(purpose).properties.reserveByCategory);
    assert.deepEqual(Object.keys(reserveMap.properties).sort(), ["crypto", "fixed_income", "real_estate_funds", "stocks"]);
    assert.deepEqual(z.object({ type: z.string() }).parse(reserveMap.properties.fixed_income), { type: "string" });
    assert.ok(properties("create_account").openingReserveByCategory);
    assert.ok(properties("configure_emergency_reserve").goalMonths);
    assert.ok(properties("reclassify_investment_position").expectedPositionId);
    const position = { accountId, referenceOn: "2026-01-31", cashMinor: "0", byCategory: { stocks: "0" },
      purpose: { reserveByCategory: { fixed_income: "1696187" } } };
    const history = await client.callTool({ name: "get_investment_positions", arguments: { accountId } });
    assert.ok(!history.isError);
    assert.equal(requests.at(-1)?.url, `http://web.test/api/v1/investments/positions?accountId=${accountId}`);
    const command = { accountId, version: 1, on: "2025-01-01", reference: "Extrato", action: {
      kind: "valuation", lotId: accountId, basis: "market", rate: "7.15", unitPrice: "1020", useForWealth: false, net: false, executable: false,
    } };
    const previewLot = await client.callTool({ name: "preview_investment_operation", arguments: command });
    assert.ok(!previewLot.isError);
    assert.deepEqual(requests.at(-1)?.body, command);
    const lot = await client.callTool({ name: "record_investment_operation", arguments: { ...command, idempotencyKey: "lot-key" } });
    assert.ok(!lot.isError);
    assert.deepEqual(requests.at(-1)?.body, command);
    assert.equal(requests.at(-1)?.headers.get("idempotency-key"), "lot-key");
    const settings = { goalMinor: "4000000", version: null, essentialCategoryIds: [] };
    const configured = await client.callTool({ name: "configure_emergency_reserve", arguments: { ...settings, idempotencyKey: "goal" } });
    assert.ok(!configured.isError);
    assert.deepEqual(requests.at(-1)?.body, settings);
    assert.equal(requests.at(-1)?.url, "http://web.test/api/v1/investments/reserve");
    const recorded = await client.callTool({ name: "record_investment_position", arguments: { ...position, idempotencyKey: "portfolio-test" } });
    assert.ok(!recorded.isError);
    assert.deepEqual(requests.at(-1)?.body, position);
    assert.equal(requests.at(-1)?.headers.get("idempotency-key"), "portfolio-test");
    assert.equal(requests.at(-1)?.headers.get("authorization"), `Bearer ${apiToken}`);
    const move = { accountId, referenceOn: "2026-01-31", expectedPositionId: null, category: "fixed_income",
      amountMinor: "1696187", fromPurpose: "strategic", toPurpose: "reserve" };
    const moved = await client.callTool({ name: "reclassify_investment_position", arguments: { ...move, idempotencyKey: "move-reserve" } });
    assert.ok(!moved.isError);
    assert.deepEqual(requests.at(-1)?.body, move);
    assert.equal(requests.at(-1)?.url, "http://web.test/api/v1/investments/positions/reclassify");
    assert.equal(requests.at(-1)?.headers.get("idempotency-key"), "move-reserve");
    assert.ok(tools.some(tool => tool.name === "get_accounts"));
    assert.ok(tools.some(tool => tool.name === "get_card_settings"));
    assert.ok(tools.some(tool => tool.name === "configure_card"));
    assert.ok(tools.some(tool => tool.name === "get_categories"));
    assert.ok(tools.some(tool => tool.name === "create_income"));
    assert.ok(tools.some(tool => tool.name === "preview_transaction"));
    assert.ok(tools.some(tool => tool.name === "pay_statement"));
    assert.ok(tools.some(tool => tool.name === "adjust_statement"));
    for (const name of ["get_expense_forecasts", "create_expense_forecast", "realize_expense_forecast", "cancel_expense_forecast", "correct_transaction", "reverse_transaction"]) {
      assert.ok(tools.some(tool => tool.name === name), `missing ${name}`);
    }

    for (const tool of tools) {
      assert.equal(tool.annotations?.readOnlyHint, /^(get|preview)_/.test(tool.name), tool.name);
      assert.equal(tool.annotations?.openWorldHint, false, tool.name);
    }
    for (const name of ["close_statement", "reverse_transaction", "correct_opening_balance", "configure_card"]) {
      assert.equal(tools.find(tool => tool.name === name)?.annotations?.destructiveHint, true, name);
    }
    assert.equal(tools.find(tool => tool.name === "create_expense")?.annotations?.destructiveHint, false);

    const correction = { accountId: "3b68c5e8-e4b7-43f1-8ce8-e8d16a0cba54", expectedOpeningBalanceMinor: "10000", openingBalanceMinor: "-10000", reason: "Corrigir sinal", idempotencyKey: "opening-correction-1" };
    const correctedOpening = await client.callTool({ name: "correct_opening_balance", arguments: correction });
    assert.equal(correctedOpening.isError, undefined);
    const forwarded = requests.find(item => item.url.endsWith("/accounts/opening-balance"))!;
    assert.equal(forwarded.headers.get("idempotency-key"), correction.idempotencyKey);
    const { idempotencyKey: _key, ...correctionBody } = correction;
    assert.deepEqual(forwarded.body, correctionBody);
    const allocation = { cardAccountId: correction.accountId, statementId: "3f194c10-21d9-4c28-bf03-11bd00eea323", amountMinor: "8000", confirmsOutstandingDebt: true };
    const allocated = await client.callTool({ name: "allocate_opening_debt", arguments: { ...allocation, idempotencyKey: "allocate-opening-1" } });
    assert.equal(allocated.isError, undefined);
    assert.equal(requests.at(-1)?.url, "http://web.test/api/v1/statements/opening-debt");
    assert.equal(requests.at(-1)?.headers.get("idempotency-key"), "allocate-opening-1");
    assert.deepEqual(requests.at(-1)?.body, allocation);
    const accountResult = await client.callTool({ name: "get_accounts", arguments: {} });
    assert.equal(accountResult.isError, undefined);
    const accounts = JSON.parse((accountResult.content as Array<{ text: string }>)[0]!.text);
    assert.equal(accounts[0].balanceMinor, "10000");
    assert.equal(accounts[1].balanceMinor, "-10000");
    assert.equal(accounts[1].hasUnallocatedOpeningDebt, true);
    const broker = { name: "Corretora", type: "investment", institutionId: "e90e4ed7-74e0-43cf-b8cf-b6f155b43093",
      currency: "BRL", openingDate: "2026-10-01", openingBalanceMinor: "1000", openingInvestments: { stocks: "12345" } };
    const createdBroker = await client.callTool({ name: "create_account", arguments: { ...broker, idempotencyKey: "broker-snapshot" } });
    assert.equal(createdBroker.isError, undefined);
    assert.equal(requests.at(-1)?.url, "http://web.test/api/v1/accounts");
    assert.equal(requests.at(-1)?.headers.get("idempotency-key"), "broker-snapshot");
    assert.deepEqual(requests.at(-1)?.body, broker);

    const cardSettings = await client.callTool({ name: "get_card_settings", arguments: { accountId: "3b68c5e8-e4b7-43f1-8ce8-e8d16a0cba54" } });
    assert.equal(cardSettings.isError, undefined);
    assert.match((cardSettings.content as Array<{ text?: string }>)[0]?.text ?? "", /"creditLimitMinor":"500000"/);
    const configuredCard = await client.callTool({ name: "configure_card", arguments: {
      accountId: "3b68c5e8-e4b7-43f1-8ce8-e8d16a0cba54", creditLimitMinor: "600000", closingDay: 21,
      dueDay: 29, billingTimezone: "America/Sao_Paulo", billingMode: "automatic", idempotencyKey: "card-config-1",
    } });
    assert.equal(configuredCard.isError, undefined);
    assert.equal(requests.at(-1)?.url, "http://web.test/api/v1/cards/configuration");
    assert.equal(requests.at(-1)?.headers.get("idempotency-key"), "card-config-1");
    const categories = await client.callTool({ name: "get_categories", arguments: {} });
    assert.equal(categories.isError, undefined);
    assert.match((categories.content as Array<{ text?: string }>)[0]?.text ?? "", /Salário/);

    const writeResult = await client.callTool({ name: "create_income", arguments: {
      idempotencyKey: "income-1", accountId: "3b68c5e8-e4b7-43f1-8ce8-e8d16a0cba54", amountMinor: "10000",
      categoryId: null, occurredOn: "2026-10-01", description: "Salário",
    } });
    assert.equal(writeResult.isError, undefined);
    assert.equal(requests.at(-1)?.url, "http://web.test/api/v1/transactions/income");
    assert.equal(requests.at(-1)?.headers.get("authorization"), `Bearer ${apiToken}`);
    assert.equal(requests.at(-1)?.headers.get("idempotency-key"), "income-1");
    assert.equal((requests.at(-1)?.body as { source: string }).source, "hermes");

    const payment = await client.callTool({ name: "pay_statement", arguments: {
      idempotencyKey: "statement-payment-1", statementId: "1a6ef40c-371d-4ead-a763-b6be838fdd60",
      fromAccountId: "3b68c5e8-e4b7-43f1-8ce8-e8d16a0cba54", amountMinor: "10000",
      occurredOn: "2026-10-01", description: "Pagamento fatura",
    } });
    assert.equal(payment.isError, undefined);
    assert.equal(requests.at(-1)?.url, "http://web.test/api/v1/statements/payment");
    assert.equal(requests.at(-1)?.headers.get("idempotency-key"), "statement-payment-1");
    assert.equal((requests.at(-1)?.body as { source: string }).source, "hermes");

    const adjustment = await client.callTool({ name: "adjust_statement", arguments: {
      idempotencyKey: "statement-adjustment-1", cardAccountId: "3b68c5e8-e4b7-43f1-8ce8-e8d16a0cba54",
      amountMinor: "30000", confirmsUnrecordedDebt: true, occurredOn: "2026-10-01", description: "Diferença da fatura",
    } });
    assert.equal(adjustment.isError, undefined);
    assert.equal(requests.at(-1)?.url, "http://web.test/api/v1/statements/adjustment");
    assert.equal(requests.at(-1)?.headers.get("idempotency-key"), "statement-adjustment-1");
    assert.equal((requests.at(-1)?.body as { source: string }).source, "hermes");

    const preview = await client.callTool({ name: "preview_transaction", arguments: { transaction: {
      operation: "income", accountId: "3b68c5e8-e4b7-43f1-8ce8-e8d16a0cba54", amountMinor: "10000",
      categoryId: null, occurredOn: "2026-10-01", description: "Prévia",
    } } });
    assert.equal(preview.isError, undefined);
    assert.equal(requests.at(-1)?.url, "http://web.test/api/v1/transactions/preview");
    assert.equal(requests.at(-1)?.headers.get("idempotency-key"), null);
    assert.equal((requests.at(-1)?.body as { source: string }).source, "hermes");

    const forecasts = await client.callTool({ name: "get_expense_forecasts", arguments: { from: "2026-10-01", to: "2026-10-31", currency: "BRL", includePending: true } });
    assert.equal(forecasts.isError, undefined);
    assert.match(requests.at(-1)?.url ?? "", /expense-forecasts\?from=2026-10-01&to=2026-10-31&currency=BRL&includePending=true/);
    const monthlySeries = await client.callTool({ name: "get_monthly_series", arguments: { from: "2026-10-01", to: "2026-10-31" } });
    assert.equal(monthlySeries.isError, undefined);
    assert.equal(requests.at(-1)?.url, "http://web.test/api/v1/reports/monthly-series?from=2026-10-01&to=2026-10-31");
    const statements = await client.callTool({ name: "get_statements", arguments: { from: "2026-10-01", to: "2026-10-31", includePending: true } });
    assert.equal(statements.isError, undefined);
    assert.equal(requests.at(-1)?.url, "http://web.test/api/v1/statements?from=2026-10-01&to=2026-10-31&includePending=true");
    await client.callTool({ name: "get_statements", arguments: { from: "2026-10-01", to: "2026-10-31", includeOpeningDebtTargets: true } });
    assert.equal(requests.at(-1)?.url, "http://web.test/api/v1/statements?from=2026-10-01&to=2026-10-31&includePending=false&includeOpeningDebtTargets=true");
    await client.callTool({ name: "get_monthly_series", arguments: { from: "2026-10-01", to: "2026-10-31", cycleStartDay: 11 } });
    assert.equal(requests.at(-1)?.url, "http://web.test/api/v1/reports/monthly-series?from=2026-10-01&to=2026-10-31&cycleStartDay=11");
    const preferences = await client.callTool({ name: "get_dashboard_preferences", arguments: {} });
    assert.equal(requests.at(-1)?.url, "http://web.test/api/auth/preferences");
    assert.deepEqual(JSON.parse((preferences.content as Array<{ text: string }>)[0]!.text), { cycleStartDay: 11, periodMode: "financial" });
    await client.callTool({ name: "get_transactions", arguments: { from: "2026-10-01", to: "2026-10-31" } });
    assert.equal(requests.at(-1)?.url, "http://web.test/api/v1/transactions?from=2026-10-01&to=2026-10-31");
    const filtered = await client.callTool({ name: "get_transactions", arguments: { from: "2026-10-01", to: "2026-10-31", accountId, search: "pão & café" } });
    assert.equal(filtered.isError, undefined);
    const filteredUrl = new URL(requests.at(-1)!.url);
    assert.deepEqual(Object.fromEntries(filteredUrl.searchParams), { from: "2026-10-01", to: "2026-10-31", accountId, search: "pão & café" });
    const text = (result: unknown) => JSON.parse((result as { content: Array<{ text: string }> }).content[0]!.text);
    const compact = await client.callTool({ name: "get_transactions", arguments: { from: "2026-10-01", to: "2026-10-31", limit: 20, detail: "compact" } });
    assert.equal(requests.at(-1)?.url, "http://web.test/api/v1/transactions?from=2026-10-01&to=2026-10-31&limit=20");
    assert.deepEqual(text(compact), [{ id: "c32a74c0-cbbb-4ecc-9fbb-6d0e902c65b6", kind: "expense", occurredOn: "2026-10-01", description: "Lanche", paymentMethod: "debit" }]);

    const beforeOverview = requests.length;
    const overview = text(await client.callTool({ name: "get_financial_overview", arguments: { from: "2026-10-01", to: "2026-10-31" } }));
    assert.deepEqual(requests.slice(beforeOverview).map(item => item.url), ["http://web.test/api/v1/overview?from=2026-10-01&to=2026-10-31"]);
    assert.equal(overview.statements[0].remainingMinor, "300");
    assert.equal("transactions" in overview, false);
    const complete = text(await client.callTool({ name: "get_financial_overview", arguments: { from: "2026-10-01", to: "2026-10-31", includeTransactions: true } }));
    assert.equal(requests.at(-1)?.url, "http://web.test/api/v1/overview?from=2026-10-01&to=2026-10-31&includeTransactions=true");
    assert.deepEqual(complete.transactions, text(compact));
    await client.callTool({ name: "get_financial_overview", arguments: { from: "2026-10-11", to: "2026-11-10", cycleStartDay: 11 } });
    assert.equal(requests.at(-1)?.url, "http://web.test/api/v1/overview?from=2026-10-11&to=2026-11-10&cycleStartDay=11");
    const beforeCurrent = requests.length;
    await client.callTool({ name: "get_financial_overview", arguments: {} });
    assert.deepEqual(requests.slice(beforeCurrent).map(item => item.url), ["http://web.test/api/v1/overview"]);
    assert.equal((await client.callTool({ name: "get_financial_overview", arguments: { from: "2026-10-01" } })).isError, true);

    // Ids and dates keep only their format in the catalog, and the server still rejects invalid ones.
    assert.deepEqual(z.object({ format: z.string(), pattern: z.string().optional() }).parse(properties("get_card_settings").accountId), { format: "uuid" });
    assert.deepEqual((await client.listTools()).tools, tools);
    const beforeInvalid = requests.length;
    assert.equal((await client.callTool({ name: "get_card_settings", arguments: { accountId: "cartao" } })).isError, true);
    assert.equal((await client.callTool({ name: "get_category_report", arguments: { from: "2026-13-01", to: "2026-13-31" } })).isError, true);
    assert.equal(requests.length, beforeInvalid);

    const categoryReport = await client.callTool({ name: "get_category_report", arguments: { from: "2026-10-01", to: "2026-10-31" } });
    assert.equal(categoryReport.isError, undefined);
    assert.equal(requests.at(-1)?.url, "http://web.test/api/v1/reports/categories?from=2026-10-01&to=2026-10-31");
    assert.match((categoryReport.content as Array<{ text?: string }>)[0]?.text ?? "", /"expenseMinor":"4200"/);
    const spending = await client.callTool({ name: "get_spending_report", arguments: { from: "2026-10-01", to: "2026-10-31", accountId } });
    assert.equal(spending.isError, undefined);
    assert.equal(requests.at(-1)?.url, `http://web.test/api/v1/reports/spending?from=2026-10-01&to=2026-10-31&accountId=${accountId}`);
    const invertedPeriod = await client.callTool({ name: "get_spending_report", arguments: { from: "2026-10-31", to: "2026-10-01" } });
    assert.equal(invertedPeriod.isError, true);
    const duplicate = await client.callTool({ name: "create_expense", arguments: {
      idempotencyKey: "expense-duplicate", accountId, amountMinor: "4200", paymentMethod: "pix", occurredOn: "2026-10-01",
      description: "Mercado", allocations: [{ categoryId: null, amountMinor: "4200" }],
    } });
    assert.equal(duplicate.isError, true);
    assert.match((duplicate.content as Array<{ text?: string }>)[0]?.text ?? "", /PLUGGY_POSSIBLE_DUPLICATE.*Nada foi gravado.*pela Web/);
    assert.doesNotMatch(JSON.stringify(duplicate), /private-match/);
    const forecastWrite = await client.callTool({ name: "create_expense_forecast", arguments: {
      idempotencyKey: "forecast-1", accountId: "3b68c5e8-e4b7-43f1-8ce8-e8d16a0cba54", expectedOn: "2026-10-10",
      amountMinor: "2500", categoryId: null, description: "Lanche",
    } });
    assert.equal(forecastWrite.isError, undefined);
    assert.equal(requests.at(-1)?.url, "http://web.test/api/v1/expense-forecasts");
    assert.equal(requests.at(-1)?.headers.get("idempotency-key"), "forecast-1");

    const realized = await client.callTool({ name: "realize_expense_forecast", arguments: {
      forecastId: "4e8a0380-a64a-431c-a0b2-8d8f24faab4a", idempotencyKey: "forecast-realize-1",
      occurredOn: "2026-10-10", paymentMethod: "debit",
    } });
    assert.equal(realized.isError, undefined);
    assert.equal(requests.at(-1)?.url, "http://web.test/api/v1/expense-forecasts/4e8a0380-a64a-431c-a0b2-8d8f24faab4a/realize");
    assert.equal((requests.at(-1)?.body as { source: string }).source, "hermes");
    assert.equal(requests.at(-1)?.headers.get("idempotency-key"), "forecast-realize-1");

    const cancelled = await client.callTool({ name: "cancel_expense_forecast", arguments: {
      forecastId: "4e8a0380-a64a-431c-a0b2-8d8f24faab4a", idempotencyKey: "forecast-cancel-1",
    } });
    assert.notEqual(cancelled.isError, true);
    assert.deepEqual(requests.at(-1)?.body, {});
    assert.match((cancelled.content as Array<{ text?: string }>)[0]?.text ?? "", /"replayed":false/);
    const cancelledReplay = await client.callTool({ name: "cancel_expense_forecast", arguments: {
      forecastId: "4e8a0380-a64a-431c-a0b2-8d8f24faab4a", idempotencyKey: "forecast-cancel-replay-1",
    } });
    assert.notEqual(cancelledReplay.isError, true);
    assert.match((cancelledReplay.content as Array<{ text?: string }>)[0]?.text ?? "", /"replayed":true/);

    const corrected = await client.callTool({ name: "correct_transaction", arguments: {
      idempotencyKey: "correct-1", transactionId: "c32a74c0-cbbb-4ecc-9fbb-6d0e902c65b6",
      reason: "Descrição ajustada", metadata: { description: "Lanche da tarde" }, actor: "forged",
    } });
    assert.equal(corrected.isError, undefined);
    assert.equal(requests.at(-1)?.url, "http://web.test/api/v1/transactions/correct");
    assert.equal(Object.hasOwn(requests.at(-1)?.body as object, "actor"), false);
    assert.equal(requests.at(-1)?.headers.get("idempotency-key"), "correct-1");

    const reversed = await client.callTool({ name: "reverse_transaction", arguments: {
      idempotencyKey: "reverse-1", transactionId: "c32a74c0-cbbb-4ecc-9fbb-6d0e902c65b6",
      occurredOn: "2026-10-02", reason: "Lançamento duplicado", actor: "forged",
    } });
    assert.equal(reversed.isError, undefined);
    assert.equal(requests.at(-1)?.url, "http://web.test/api/v1/transactions/reverse");
    assert.equal(Object.hasOwn(requests.at(-1)?.body as object, "actor"), false);
    assert.equal(requests.at(-1)?.headers.get("idempotency-key"), "reverse-1");

    const apiError = await client.callTool({ name: "get_monthly_summary", arguments: { from: "2026-10-01", to: "2026-10-31" } });
    assert.equal(apiError.isError, true);
    assert.match((apiError.content as Array<{ text?: string }>)[0]?.text ?? "", /NOT_FOUND/);
    assert.doesNotMatch(JSON.stringify(apiError), /api-secret/);

    const invalidJson = await fetch(`http://127.0.0.1:${address.port}/mcp`, {
      method: "POST", headers: { authorization: `Bearer ${token}`, accept: "application/json, text/event-stream", "content-type": "application/json" }, body: "{",
    });
    assert.equal(invalidJson.status, 400);
    const tooLarge = await fetch(`http://127.0.0.1:${address.port}/mcp`, {
      method: "POST", headers: { authorization: `Bearer ${token}`, accept: "application/json, text/event-stream", "content-type": "application/json" }, body: JSON.stringify({ data: "x".repeat(65_536) }),
    });
    assert.equal(tooLarge.status, 413);
  } finally {
    await client.close().catch(() => undefined);
    await new Promise<void>((resolve, reject) => httpServer.close(error => error ? reject(error) : resolve()));
  }
});

test("Pluggy MCP authenticates separately and exposes only review tools", async () => {
  const scopedToken = "pluggy-hermes-token-with-at-least-32-bytes";
  const scopedApiToken = "pluggy-api-token-with-at-least-32-bytes";
  const financeApi = new WebApiClient("http://web.test/api/", apiToken, async () => { throw new Error("finance API called"); });
  const requests: string[] = [];
  const pluggyApi = new WebApiClient("http://web.test/api/", scopedApiToken, async (input, init) => {
    assert.equal(new Headers(init?.headers).get("authorization"), `Bearer ${scopedApiToken}`);
    requests.push(String(input));
    return Response.json({ ok: true, data: [] });
  });
  const server = createHttpServer(createMcpApp(token, financeApi, { token: scopedToken, api: pluggyApi }));
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const baseUrl = `http://127.0.0.1:${address.port}`;
  const client = new Client({ name: "pluggy-review-test", version: "0.0.0" });
  try {
    const forbidden = await fetch(baseUrl + "/mcp", { headers: { authorization: `Bearer ${scopedToken}` } });
    assert.equal(forbidden.status, 401);
    const legacy = await fetch(baseUrl + "/mcp/pluggy", { headers: { authorization: `Bearer ${token}` } });
    assert.equal(legacy.status, 401);
    await client.connect(new StreamableHTTPClientTransport(new URL(baseUrl + "/mcp/pluggy"), {
      requestInit: { headers: { authorization: `Bearer ${scopedToken}` } },
    }));
    const tools = await client.listTools();
    assert.deepEqual(tools.tools.map(tool => tool.name).sort(), ["get_pluggy_pending_reviews", "propose_pluggy_review_context"]);
    const result = await client.callTool({ name: "get_pluggy_pending_reviews", arguments: {} });
    assert.ok(!result.isError);
    assert.deepEqual(requests, ["http://web.test/api/v1/pluggy/agent"]);
  } finally {
    await client.close();
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
});
