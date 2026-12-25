import assert from "node:assert/strict";
import test from "node:test";
import { DomainError } from "@finance/domain";
import { GET } from "../app/api/v1/[...path]/route";
import { domainErrorResponse } from "./http";

test("route boundary returns the typed idempotency conflict instead of rejecting", async () => {
  const response = domainErrorResponse(new DomainError("IDEMPOTENCY_CONFLICT", "Chave de idempotência reutilizada com dados diferentes"));
  assert.equal(response.status, 409);
  assert.deepEqual(await response.json(), { ok: false, error: {
    code: "IDEMPOTENCY_CONFLICT", message: "Chave de idempotência reutilizada com dados diferentes",
  } });
});

test("route boundary maps domain validation failures to 422", async () => {
  const response = domainErrorResponse(new DomainError("INVALID_ACCOUNT_TYPE", "Conta incompatível"));
  assert.equal(response.status, 422);
  assert.deepEqual(await response.json(), { ok: false, error: { code: "INVALID_ACCOUNT_TYPE", message: "Conta incompatível" } });
});

test("POST awaits rejected financial writes and returns the domain envelope", async () => {
  const token = process.env.MCP_API_TOKEN;
  const runtime = globalThis as typeof globalThis & { marvinFinance?: unknown; marvinRepository?: unknown };
  const previousService = runtime.marvinFinance;
  const previousRepository = runtime.marvinRepository;
  process.env.MCP_API_TOKEN = "test-api-token-with-at-least-32-bytes-long";
  runtime.marvinRepository = {};
  try {
    for (const [code, status] of [["IDEMPOTENCY_CONFLICT", 409], ["INVALID_ACCOUNT_TYPE", 422]] as const) {
      runtime.marvinFinance = {
        createIncome: async () => { throw new DomainError(code, "domain rejection"); },
        transactionHistory: async () => [],
      };
      const response = await (await import("../app/api/v1/[...path]/route")).POST(new Request("http://localhost/api/v1/transactions/income", {
        method: "POST", headers: { authorization: `Bearer ${process.env.MCP_API_TOKEN}`, "content-type": "application/json", "idempotency-key": `route-${code}` },
        body: JSON.stringify({ accountId: "3b68c5e8-e4b7-43f1-8ce8-e8d16a0cba54", amountMinor: "2500", categoryId: null, occurredOn: "2026-10-01", description: "Salário" }),
      }), { params: Promise.resolve({ path: ["transactions", "income"] }) });
      assert.equal(response.status, status);
      assert.equal((await response.json() as { error: { code: string } }).error.code, code);
    }
  } finally {
    if (token === undefined) delete process.env.MCP_API_TOKEN;
    else process.env.MCP_API_TOKEN = token;
    if (previousService === undefined) delete runtime.marvinFinance;
    else runtime.marvinFinance = previousService;
    if (previousRepository === undefined) delete runtime.marvinRepository;
    else runtime.marvinRepository = previousRepository;
  }
});

test("credit purchase maps a DomainError from a second module instance to its typed conflict", async () => {
  const originalToken = process.env.MCP_API_TOKEN;
  const runtime = globalThis as typeof globalThis & { marvinFinance?: unknown; marvinRepository?: unknown };
  const previousService = runtime.marvinFinance;
  const previousRepository = runtime.marvinRepository;
  process.env.MCP_API_TOKEN = "test-api-token-with-at-least-32-bytes-long";
  runtime.marvinRepository = {};
  runtime.marvinFinance = {
    createCreditPurchase: async () => { throw { name: "DomainError", code: "CONFLICT", message: "Não é possível alterar uma fatura fechada" }; },
  };
  try {
    const response = await (await import("../app/api/v1/[...path]/route")).POST(new Request("http://localhost/api/v1/transactions/credit-purchase", {
      method: "POST",
      headers: { authorization: `Bearer ${process.env.MCP_API_TOKEN}`, "content-type": "application/json", "idempotency-key": "closed-statement-purchase" },
      body: JSON.stringify({
        occurredOn: "2026-10-25", description: "Three installments", source: "manual", cardAccountId: "3b68c5e8-e4b7-43f1-8ce8-e8d16a0cba54",
        totalAmountMinor: "100000", installmentCount: 3,
        allocations: [{ categoryId: "4b68c5e8-e4b7-43f1-8ce8-e8d16a0cba54", amountMinor: "100000" }],
      }),
    }), { params: Promise.resolve({ path: ["transactions", "credit-purchase"] }) });
    assert.equal(response.status, 409);
    assert.deepEqual(await response.json(), { ok: false, error: { code: "CONFLICT", message: "Não é possível alterar uma fatura fechada" } });
  } finally {
    if (originalToken === undefined) delete process.env.MCP_API_TOKEN;
    else process.env.MCP_API_TOKEN = originalToken;
    if (previousService === undefined) delete runtime.marvinFinance;
    else runtime.marvinFinance = previousService;
    if (previousRepository === undefined) delete runtime.marvinRepository;
    else runtime.marvinRepository = previousRepository;
  }
});

test("a failed session lookup stays a JSON 401 at the GET handler boundary", async () => {
  const originalToken = process.env.MCP_API_TOKEN;
  delete process.env.MCP_API_TOKEN;
  try {
    const response = await GET(new Request("http://localhost/api/v1/accounts"), { params: Promise.resolve({ path: ["accounts"] }) });
    assert.equal(response.status, 401);
    assert.deepEqual(await response.json(), { ok: false, error: { code: "UNAUTHENTICATED", message: "Entre para continuar." } });
  } finally {
    if (originalToken === undefined) delete process.env.MCP_API_TOKEN;
    else process.env.MCP_API_TOKEN = originalToken;
  }
});

test("category report endpoint validates the period and serializes categorized totals", async () => {
  const token = process.env.MCP_API_TOKEN;
  const runtime = globalThis as typeof globalThis & { marvinFinance?: unknown; marvinRepository?: unknown };
  const previousService = runtime.marvinFinance;
  const previousRepository = runtime.marvinRepository;
  process.env.MCP_API_TOKEN = "test-api-token-with-at-least-32-bytes-long";
  runtime.marvinRepository = {};
  runtime.marvinFinance = { categoryReport: async (from: string, to: string) => {
    assert.equal(from, "2026-10-01"); assert.equal(to, "2026-10-31");
    return [{ currency: "BRL", categoryId: null, categoryName: null, incomeMinor: "0", expenseMinor: "1250", netMinor: "-1250" }];
  } };
  try {
    const headers = { authorization: `Bearer ${process.env.MCP_API_TOKEN}` };
    const context = { params: Promise.resolve({ path: ["reports", "categories"] }) };
    const response = await GET(new Request("http://localhost/api/v1/reports/categories?from=2026-10-01&to=2026-10-31", { headers }), context);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { ok: true, data: [{ currency: "BRL", categoryId: null, categoryName: null, incomeMinor: "0", expenseMinor: "1250", netMinor: "-1250" }] });
    const invalid = await GET(new Request("http://localhost/api/v1/reports/categories?from=invalid&to=2026-10-31", { headers }), context);
    assert.equal(invalid.status, 400);
  } finally {
    if (token === undefined) delete process.env.MCP_API_TOKEN; else process.env.MCP_API_TOKEN = token;
    if (previousService === undefined) delete runtime.marvinFinance; else runtime.marvinFinance = previousService;
    if (previousRepository === undefined) delete runtime.marvinRepository; else runtime.marvinRepository = previousRepository;
  }
});

test("monthly series validates dates and serializes its response", async () => {
  const token = process.env.MCP_API_TOKEN;
  const runtime = globalThis as typeof globalThis & { marvinFinance?: unknown; marvinRepository?: unknown };
  const previousService = runtime.marvinFinance, previousRepository = runtime.marvinRepository;
  process.env.MCP_API_TOKEN = "test-api-token-with-at-least-32-bytes-long"; runtime.marvinRepository = {};
  runtime.marvinFinance = { monthlySeries: async (from: string, to: string) => [{ from, to, balancesByCurrency: { BRL: "0" }, incomeMinorByCurrency: { BRL: "100" }, expenseMinorByCurrency: { BRL: "20" } }] };
  try {
    const headers = { authorization: `Bearer ${process.env.MCP_API_TOKEN}` }, context = { params: Promise.resolve({ path: ["reports", "monthly-series"] }) };
    const response = await GET(new Request("http://localhost/api/v1/reports/monthly-series?from=2026-10-01&to=2026-10-31", { headers }), context);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { ok: true, data: [{ from: "2026-10-01", to: "2026-10-31", balancesByCurrency: { BRL: "0" }, incomeMinorByCurrency: { BRL: "100" }, expenseMinorByCurrency: { BRL: "20" } }] });
    assert.equal((await GET(new Request("http://localhost/api/v1/reports/monthly-series?from=nope&to=2026-10-31", { headers }), context)).status, 400);
  } finally {
    if (token === undefined) delete process.env.MCP_API_TOKEN; else process.env.MCP_API_TOKEN = token;
    if (previousService === undefined) delete runtime.marvinFinance; else runtime.marvinFinance = previousService;
    if (previousRepository === undefined) delete runtime.marvinRepository; else runtime.marvinRepository = previousRepository;
  }
});

test("report trends and daily spending validate the period and serialize their responses", async () => {
  const token = process.env.MCP_API_TOKEN;
  const runtime = globalThis as typeof globalThis & { marvinFinance?: unknown; marvinRepository?: unknown };
  const previousService = runtime.marvinFinance, previousRepository = runtime.marvinRepository;
  process.env.MCP_API_TOKEN = "test-api-token-with-at-least-32-bytes-long"; runtime.marvinRepository = {};
  const trends = [{ from: "2026-10-01", to: "2026-10-31", categories: [{ currency: "BRL", categoryId: null, categoryName: null, incomeMinor: "0", expenseMinor: "1250", netMinor: "-1250" }] }];
  const days = [{ date: "2026-10-05", expenseMinor: "1250" }];
  runtime.marvinFinance = {
    reportTrends: async (from: string, to: string) => { assert.deepEqual([from, to], ["2026-10-01", "2026-10-31"]); return trends; },
    dailySpending: async (from: string, to: string) => { assert.deepEqual([from, to], ["2026-10-01", "2026-10-31"]); return days; },
  };
  try {
    const headers = { authorization: `Bearer ${process.env.MCP_API_TOKEN}` };
    const call = (path: string, query: string, init: RequestInit = { headers }) => GET(new Request(`http://localhost/api/v1/reports/${path}?${query}`, init), { params: Promise.resolve({ path: ["reports", path] }) });
    for (const [path, data] of [["trends", trends], ["daily-spending", days]] as const) {
      const response = await call(path, "from=2026-10-01&to=2026-10-31");
      assert.equal(response.status, 200);
      assert.deepEqual(await response.json(), { ok: true, data });
      assert.equal((await call(path, "from=nope&to=2026-10-31")).status, 400);
      assert.equal((await call(path, "from=2026-10-01&to=2026-10-31", {})).status, 401);
    }
    assert.equal((await call("trends", "from=2024-01-01&to=2026-10-31")).status, 400);
  } finally {
    if (token === undefined) delete process.env.MCP_API_TOKEN; else process.env.MCP_API_TOKEN = token;
    if (previousService === undefined) delete runtime.marvinFinance; else runtime.marvinFinance = previousService;
    if (previousRepository === undefined) delete runtime.marvinRepository; else runtime.marvinRepository = previousRepository;
  }
});

test("pending query validates booleans and account creation rejects non-BRL currency", async () => {
  const token = process.env.MCP_API_TOKEN;
  const runtime = globalThis as typeof globalThis & { marvinFinance?: unknown; marvinRepository?: unknown };
  const previousService = runtime.marvinFinance, previousRepository = runtime.marvinRepository;
  process.env.MCP_API_TOKEN = "test-api-token-with-at-least-32-bytes-long"; runtime.marvinRepository = {};
  runtime.marvinFinance = { statementDetails: async ({ includePending }: { includePending: boolean }) => { assert.equal(includePending, true); return []; }, listExpenseForecasts: async (_from: string, _to: string, _currency: string | undefined, pending: boolean) => { assert.equal(pending, true); return []; } };
  try {
    const headers = { authorization: `Bearer ${process.env.MCP_API_TOKEN}` };
    for (const route of ["statements", "expense-forecasts"]) {
      const context = { params: Promise.resolve({ path: [route] }) };
      const valid = await GET(new Request(`http://localhost/api/v1/${route}?from=2026-10-01&to=2026-10-31&includePending=true`, { headers }), context);
      assert.equal(valid.status, 200);
      const invalid = await GET(new Request(`http://localhost/api/v1/${route}?from=2026-10-01&to=2026-10-31&includePending=yes`, { headers }), context);
      assert.equal(invalid.status, 400);
    }
    const postContext = { params: Promise.resolve({ path: ["accounts"] }) };
    const response = await (await import("../app/api/v1/[...path]/route")).POST(new Request("http://localhost/api/v1/accounts", { method: "POST", headers: { ...headers, "content-type": "application/json", "idempotency-key": "eur-account" }, body: JSON.stringify({ name: "Euro", type: "checking", currency: "EUR", openingBalanceMinor: "0", openingDate: "2026-01-01", institutionId: null }) }), postContext);
    assert.equal(response.status, 400);
  } finally {
    if (token === undefined) delete process.env.MCP_API_TOKEN; else process.env.MCP_API_TOKEN = token;
    if (previousService === undefined) delete runtime.marvinFinance; else runtime.marvinFinance = previousService;
    if (previousRepository === undefined) delete runtime.marvinRepository; else runtime.marvinRepository = previousRepository;
  }
});

test("opening balance endpoint validates signed values and passes idempotency to domain", async () => {
  const originalToken = process.env.MCP_API_TOKEN;
  const runtime = globalThis as typeof globalThis & { marvinFinance?: unknown; marvinRepository?: unknown };
  const previousService = runtime.marvinFinance, previousRepository = runtime.marvinRepository;
  process.env.MCP_API_TOKEN = "test-api-token-with-at-least-32-bytes-long";
  runtime.marvinRepository = {};
  const body = { accountId: "3b68c5e8-e4b7-43f1-8ce8-e8d16a0cba54", expectedOpeningBalanceMinor: "4500", openingBalanceMinor: "-4500", reason: "Corrigir sinal" };
  let calls = 0;
  runtime.marvinFinance = { correctOpeningBalance: async (input: unknown, key: string) => { calls++; assert.deepEqual(input, body); assert.equal(key, "correct-opening"); return body.accountId; } };
  try {
    const { POST } = await import("../app/api/v1/[...path]/route");
    for (const [payload, status] of [[body, 200], [{ ...body, openingBalanceMinor: "1.2" }, 400], [{ ...body, reason: "" }, 400]] as const) {
      const response = await POST(new Request("http://localhost/api/v1/accounts/opening-balance", { method: "POST", headers: { authorization: `Bearer ${process.env.MCP_API_TOKEN}`, "content-type": "application/json", "idempotency-key": "correct-opening" }, body: JSON.stringify(payload) }), { params: Promise.resolve({ path: ["accounts", "opening-balance"] }) });
      assert.equal(response.status, status);
    }
    assert.equal(calls, 1);
  } finally {
    if (originalToken === undefined) delete process.env.MCP_API_TOKEN; else process.env.MCP_API_TOKEN = originalToken;
    runtime.marvinFinance = previousService; runtime.marvinRepository = previousRepository;
  }
});

test("spending report validates the account filter and keeps the consolidated scope optional", async () => {
  const token = process.env.MCP_API_TOKEN;
  const runtime = globalThis as typeof globalThis & { marvinFinance?: unknown; marvinRepository?: unknown };
  const previousService = runtime.marvinFinance, previousRepository = runtime.marvinRepository;
  process.env.MCP_API_TOKEN = "test-api-token-with-at-least-32-bytes-long";
  const accountId = crypto.randomUUID();
  const calls: (string | undefined)[] = [];
  const data = { categories: [], paymentMethods: [{ method: "credit", amountMinor: "900" }] };
  runtime.marvinRepository = {};
  runtime.marvinFinance = { spendingReport: async (from: string, to: string, account?: string) => {
    assert.equal(from, "2026-10-01");
    assert.equal(to, "2026-10-31");
    calls.push(account);
    return data;
  } };
  try {
    const headers = { authorization: `Bearer ${process.env.MCP_API_TOKEN}` };
    const context = { params: Promise.resolve({ path: ["reports", "spending"] }) };
    const url = "http://localhost/api/v1/reports/spending?from=2026-10-01&to=2026-10-31";
    const scoped = await GET(new Request(`${url}&accountId=${accountId}`, { headers }), context);
    assert.equal(scoped.status, 200);
    assert.deepEqual(await scoped.json(), { ok: true, data });
    assert.equal((await GET(new Request(url, { headers }), context)).status, 200);
    assert.equal((await GET(new Request(`${url}&accountId=invalid`, { headers }), context)).status, 400);
    assert.deepEqual(calls, [accountId, undefined]);
  } finally {
    if (token === undefined) delete process.env.MCP_API_TOKEN; else process.env.MCP_API_TOKEN = token;
    if (previousService === undefined) delete runtime.marvinFinance; else runtime.marvinFinance = previousService;
    if (previousRepository === undefined) delete runtime.marvinRepository; else runtime.marvinRepository = previousRepository;
  }
});

test("MCP bearer filters transactions and only reads the dashboard preference", async () => {
  const token = process.env.MCP_API_TOKEN;
  const runtime = globalThis as typeof globalThis & { marvinFinance?: unknown; marvinRepository?: unknown; marvinAuth?: unknown };
  const previous = { marvinFinance: runtime.marvinFinance, marvinRepository: runtime.marvinRepository, marvinAuth: runtime.marvinAuth };
  process.env.MCP_API_TOKEN = "test-api-token-with-at-least-32-bytes-long";
  const headers = { authorization: `Bearer ${process.env.MCP_API_TOKEN}` };
  const calls: unknown[][] = [];
  let updates = 0;
  let preferences: unknown = { cycleStartDay: 11, periodMode: "financial" };
  runtime.marvinRepository = {};
  runtime.marvinFinance = { transactionHistory: async (...input: unknown[]) => { calls.push(input); return []; } };
  runtime.marvinAuth = { readOwnerPreferences: async () => preferences, updateDashboardPreferences: async () => { updates++; return preferences; } };
  try {
    const history = (query: string) => GET(new Request(`http://localhost/api/v1/transactions?from=2026-10-01&to=2026-10-31${query}`, { headers }), { params: Promise.resolve({ path: ["transactions"] }) });
    const accountId = "3b68c5e8-e4b7-43f1-8ce8-e8d16a0cba54";
    assert.equal((await history("")).status, 200);
    assert.equal((await history(`&accountId=${accountId}&search=${encodeURIComponent(" pão ")}`)).status, 200);
    assert.deepEqual(calls, [["2026-10-01", "2026-10-31", {}], ["2026-10-01", "2026-10-31", { accountId, search: "pão" }]]);
    for (const query of ["&accountId=conta", "&categoryId=", "&search=%20", `&search=${"a".repeat(101)}`]) assert.equal((await history(query)).status, 400);
    assert.equal(calls.length, 2);

    const route = await import("../app/api/auth/preferences/route");
    const read = await route.GET(new Request("http://localhost/api/auth/preferences", { headers }));
    assert.equal(read.headers.get("cache-control"), "no-store");
    assert.deepEqual(await read.json(), { ok: true, data: preferences });
    const write = await route.PATCH(new Request("http://localhost/api/auth/preferences", { method: "PATCH", headers, body: JSON.stringify({ cycleStartDay: 5 }) }));
    assert.equal(write.status, 403);
    assert.equal(updates, 0);
    preferences = null;
    assert.equal((await route.GET(new Request("http://localhost/api/auth/preferences", { headers }))).status, 404);
  } finally {
    if (token === undefined) delete process.env.MCP_API_TOKEN;
    else process.env.MCP_API_TOKEN = token;
    Object.assign(runtime, previous);
  }
});
