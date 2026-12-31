/**
 * Mede o carregamento do painel e das ferramentas MCP com dados fictícios. Não use com dados reais.
 *
 *   pnpm perf:up      sobe um PostgreSQL descartável no Docker
 *   pnpm perf:check   gera o build e reprova o que passar dos limites de performance-budgets.json
 *   pnpm perf:down    remove o PostgreSQL descartável
 *
 * `check` conta chamadas, consultas SQL e bytes, sempre com os mesmos dados e a mesma data, então o resultado não depende
 * da máquina. `check --update` grava os valores medidos como nova referência. Para medir tempo:
 *
 *   pnpm --filter @finance/web exec tsx ../../scripts/benchmark-performance.mts seed --disposable
 *   pnpm --filter @finance/web exec tsx ../../scripts/benchmark-performance.mts run [--root <checkout>] [--output <arquivo.json>]
 *
 * BENCHMARK_ADMIN_URL troca o PostgreSQL. `seed` e `check` recriam o banco `marvin_benchmark` e trocam as senhas dos usuários
 * `marvin_app` e `marvin_migrator`. Em outro servidor que já tenha esses usuários, é preciso confirmar com `--disposable`.
 * As consultas SQL exigem pg_stat_statements em shared_preload_libraries.
 * PLAYWRIGHT_MODULE (package.json do playwright-core) e CHROMIUM_EXECUTABLE medem o painel no navegador. `check` exige o primeiro.
 */
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import net from "node:net";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { provisionDatabaseRoles } from "../packages/db/src/database-roles.ts";
import { createDatabase, createFinanceRepository, provisionOwner } from "../packages/db/src/index.ts";
import { migrateDatabase } from "../packages/db/src/migrate-database.ts";
import { addMonths, FinanceService } from "../packages/domain/src/index.ts";
import { fixedClock } from "./fixed-clock.mjs";
import { compareWithBudgets, type Budgets, type Measures } from "./performance-budgets.mts";

const { values, positionals } = parseArgs({ allowPositionals: true, options: {
  root: { type: "string" }, output: { type: "string" }, months: { type: "string", default: "24" }, disposable: { type: "boolean", default: false }, update: { type: "boolean", default: false }, samples: { type: "string", default: "15" },
} });
const checking = positionals[0] === "check";
const adminUrl = process.env.BENCHMARK_ADMIN_URL ?? `postgresql://postgres:benchmark@127.0.0.1:${process.env.BENCHMARK_DB_PORT ?? "55440"}/postgres`;
const database = "marvin_benchmark";
// Fixed credentials: this database only ever holds fictitious data.
const appPassword = "benchmark-app-".padEnd(40, "a"), migrationPassword = "benchmark-migrator-".padEnd(40, "b"), ownerPassword = "benchmark-owner-password";
const apiToken = "benchmark-api-token-".padEnd(40, "c"), hermesToken = "benchmark-hermes-token-".padEnd(40, "d");
const connection = (user?: string, password?: string) => {
  const url = new URL(adminUrl);
  url.pathname = `/${database}`;
  if (user) { url.username = user; url.password = password ?? ""; }
  return url.href;
};
// Late in the month, so the current period is full.
const checkNow = "2026-10-28T15:00:00Z";
const today = new Intl.DateTimeFormat("sv-SE", { timeZone: "America/Sao_Paulo", dateStyle: "short" }).format(checking ? new Date(checkNow) : new Date());

async function seed(months: number) {
  const maintenance = createDatabase(adminUrl);
  try {
    // Roles belong to the whole server, so their passwords would change for a real Marvin there too.
    const roles = await maintenance.pool.query("SELECT 1 FROM pg_roles WHERE rolname IN ('marvin_app', 'marvin_migrator')");
    if (roles.rowCount && !values.disposable && process.env.BENCHMARK_ADMIN_URL) throw new Error("Este servidor já tem usuários do Marvin, e o seed trocaria as senhas deles. Use outro servidor ou, se ele for descartável, repita com --disposable.");
    await maintenance.pool.query(`DROP DATABASE IF EXISTS ${database} WITH (FORCE)`);
    await maintenance.pool.query(`CREATE DATABASE ${database}`);
  } finally { await maintenance.pool.end(); }
  const operator = createDatabase(connection());
  try { await provisionDatabaseRoles(operator.pool, { appPassword, migrationPassword, adoptExisting: true, rotatePasswords: true }); }
  finally { await operator.pool.end(); }
  await migrateDatabase(connection("marvin_migrator", migrationPassword));

  const { db, pool } = createDatabase(connection());
  try {
    await provisionOwner(db, "owner", ownerPassword);
    const { rows: [space] } = await pool.query("SELECT id FROM financial_spaces");
    const service = new FinanceService(createFinanceRepository(db, { spaceId: space.id, actor: "maintenance" }));
    let sequence = 0;
    const key = () => `benchmark-${sequence++}`;
    const openingDate = addMonths(today, -months, 1);
    const day = Number(today.slice(-2));
    const metadata = { source: "manual", reviewStatus: "confirmed" } as const;
    const category = (name: string, type: "income" | "expense" = "expense") => service.createCategory({ name, type, parentId: null }, key());
    const salary = await category("Salário fictício", "income"), extra = await category("Extra fictício", "income");
    const spending: string[] = [];
    for (const name of ["Mercado", "Restaurantes", "Moradia", "Transporte", "Saúde", "Lazer", "Educação", "Assinaturas", "Casa", "Vestuário", "Pets", "Viagem"]) spending.push(await category(`${name} fictício`));
    const bank = await service.createInstitution({ name: "Banco fictício" }, key()), broker = await service.createInstitution({ name: "Corretora fictícia" }, key());
    const base = { openingDate, currency: "BRL", institutionId: bank };
    const checking = await service.createAccount({ ...base, name: "Conta principal", type: "checking", openingBalanceMinor: 900000n }, key());
    const second = await service.createAccount({ ...base, name: "Conta secundária", type: "checking", openingBalanceMinor: 300000n }, key());
    const savings = await service.createAccount({ ...base, name: "Poupança", type: "savings", openingBalanceMinor: 1500000n }, key());
    const investment = await service.createAccount({ ...base, name: "Carteira", type: "investment", institutionId: broker, openingBalanceMinor: 50000n,
      openingInvestments: { fixed_income: "2500000", stocks: "900000" }, openingReserveByCategory: { fixed_income: "1000000" } }, key());
    const cards: string[] = [];
    for (const [name, closingDay, dueDay] of [["Cartão A", 20, 28], ["Cartão B", 5, 12]] as const) {
      cards.push(await service.createAccount({ ...base, name, type: "credit_card", openingBalanceMinor: 0n,
        cardSettings: { creditLimitMinor: 2000000n, closingDay, dueDay, billingTimezone: "America/Sao_Paulo", billingMode: "automatic", reportingAccountId: checking } }, key()));
    }
    await service.configureReserve({ goalMinor: null, goalMonths: 6, version: null, essentialCategoryIds: spending.slice(0, 5) }, key(), "manual");

    for (let month = -months; month <= 0; month++) {
      const on = (value: number) => addMonths(today, month, month ? value : Math.min(value, day));
      await service.createIncome({ ...metadata, occurredOn: on(1), accountId: checking, categoryId: salary, description: "Salário", amountMinor: "1500000" }, key());
      if (month % 2 === 0) await service.createIncome({ ...metadata, occurredOn: on(15), accountId: second, categoryId: extra, description: "Trabalho extra", amountMinor: "120000" }, key());
      for (let index = 0; index < 28; index++) {
        const amountMinor = String(1500 + (index * 977 + Math.abs(month) * 131) % 24000);
        const { value } = await service.createExpense({ ...metadata, occurredOn: on(index + 1), accountId: index % 4 ? checking : second, amountMinor,
          description: `Despesa fictícia ${index + 1}`, paymentMethod: index % 3 ? "debit" : "pix", allocations: [{ categoryId: spending[index % spending.length]!, amountMinor }] }, key());
        if (index === 7) await service.correctTransaction({ transactionId: value.id, reason: "Categoria ajustada", metadata: { description: "Despesa corrigida" },
          allocations: [{ categoryId: spending[2]!, amountMinor }] }, key(), { actor: "benchmark", source: "manual" });
        if (index === 11) await service.reverseTransaction({ transactionId: value.id, occurredOn: on(index + 1), reason: "Lançamento duplicado" }, key(), { actor: "benchmark", source: "manual" });
        if (index === 13) await service.createRefund({ ...metadata, occurredOn: on(20), originalTransactionId: value.id, accountId: index % 4 ? checking : second, amountMinor: "500", description: "Reembolso parcial" }, key());
      }
      for (let index = 0; index < 34; index++) {
        const amount = String(2400 + (index * 1213 + Math.abs(month) * 89) % 38000);
        await service.createCreditPurchase({ ...metadata, occurredOn: on(index % 28 + 1), cardAccountId: cards[index % 2]!, description: `Compra fictícia ${index + 1}`,
          totalAmountMinor: amount, installmentCount: index % 11 === 0 ? 6 : 1, allocations: [{ categoryId: spending[index % spending.length]!, amountMinor: amount }] }, key());
      }
      await service.createTransfer({ ...metadata, occurredOn: on(6), description: "Reserva mensal", fromAccountId: checking, toAccountId: savings, amountMinor: "50000" }, key());
      await service.createTransfer({ ...metadata, occurredOn: on(7), description: "Aporte mensal", fromAccountId: checking, toAccountId: investment, amountMinor: "100000" }, key());
      // Close and pay as time passes, so later purchases never reach a closed statement.
      for (const statement of await service.closeAutomaticStatements(addMonths(today, month, month ? 28 : day))) {
        const { remainingMinor } = await service.statementDetail(statement.id);
        if (statement.dueOn <= today && remainingMinor > 0n) await service.payStatement({ ...metadata, occurredOn: statement.dueOn, statementId: statement.id,
          fromAccountId: checking, description: "Pagamento de fatura", amountMinor: remainingMinor.toString() }, key());
      }
    }
    for (let index = 1; index <= 4; index++) await service.createExpenseForecast({ accountId: checking, categoryId: spending[index]!, expectedOn: addMonths(today, index, 10), amountMinor: "45000", description: `Previsão ${index}` }, key());
    await pool.query("ANALYZE");
    const { rows } = await pool.query("SELECT (SELECT count(*)::int FROM transactions) AS transactions, (SELECT count(*)::int FROM card_statement_items) AS items, (SELECT count(*)::int FROM card_statements) AS statements");
    console.log(JSON.stringify(rows[0]));
  } finally { await pool.end(); }
}

async function freePort() {
  const server = net.createServer();
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as net.AddressInfo;
  await new Promise(resolve => server.close(resolve));
  return port;
}

async function ready(url: string, child: ChildProcess) {
  for (let attempt = 0; attempt < 200; attempt++) {
    if (child.exitCode !== null) throw new Error(`Servidor encerrou com código ${child.exitCode}`);
    if (await fetch(url).then(response => response.ok, () => false)) return;
    await delay(100);
  }
  throw new Error(`Sem resposta de ${new URL(url).pathname}`);
}

const percentile = (samples: number[], ratio: number) => [...samples].sort((a, b) => a - b)[Math.min(samples.length - 1, Math.floor(samples.length * ratio))]!;

async function run() {
  const root = path.resolve(values.root ?? path.join(path.dirname(fileURLToPath(import.meta.url)), ".."));
  const samples = checking ? 1 : Number(values.samples);
  const [webPort, mcpPort] = [await freePort(), await freePort()];
  const origin = `http://127.0.0.1:${webPort}`;
  const env = { ...process.env, NODE_ENV: "production", NEXT_TELEMETRY_DISABLED: "1", DATABASE_URL: connection("marvin_app", appPassword),
    APP_ORIGIN: origin, MCP_API_TOKEN: apiToken, MCP_HERMES_BEARER_TOKEN: hermesToken, MCP_API_URL: `${origin}/api/`, MCP_PORT: String(mcpPort),
    ...(checking && { BENCHMARK_NOW: checkNow, NODE_OPTIONS: `--import ${new URL("./fixed-clock.mjs", import.meta.url).href}` }) } as NodeJS.ProcessEnv;
  const web = spawn(process.execPath, [path.join(root, "apps/web/node_modules/next/dist/bin/next"), "start", "--hostname", "127.0.0.1", "--port", String(webPort)], { cwd: path.join(root, "apps/web"), env, stdio: "ignore" });
  const mcp = spawn(process.execPath, [path.join(root, "apps/mcp/dist/index.js")], { cwd: path.join(root, "apps/mcp"), env, stdio: "ignore" });
  const admin = createDatabase(connection());
  try {
    await ready(`${origin}/api/health`, web);
    await ready(`http://127.0.0.1:${mcpPort}/healthz`, mcp);
    const counted = await admin.pool.query("CREATE EXTENSION IF NOT EXISTS pg_stat_statements").then(() => true, () => false);
    const queries = async (work: () => Promise<unknown>) => {
      if (!counted) { await work(); return null; }
      await admin.pool.query("SELECT pg_stat_statements_reset()");
      await work();
      const { rows } = await admin.pool.query("SELECT coalesce(sum(calls), 0)::int AS calls FROM pg_stat_statements s JOIN pg_roles r ON r.oid = s.userid WHERE r.rolname = 'marvin_app'");
      return rows[0].calls as number;
    };
    const measure = async (work: () => Promise<number>) => {
      const times: number[] = [];
      let bytes = 0;
      for (let index = -3; index < samples; index++) {
        const start = performance.now();
        bytes = await work();
        if (index >= 0) times.push(performance.now() - start);
      }
      return { p50Ms: percentile(times, 0.5), p95Ms: percentile(times, 0.95), bytes, queries: await queries(work) };
    };
    const get = async (route: string) => {
      const response = await fetch(`${origin}/api/${route}`, { headers: { authorization: `Bearer ${apiToken}` } });
      const body = await response.text();
      assert.equal(response.status, 200, `${route}: ${body.slice(0, 200)}`);
      return Buffer.byteLength(body);
    };
    const month = { from: addMonths(today, 0, 1), to: today }, year = Number(today.slice(0, 4));
    const report = `from=${month.from}&to=${month.to}`, seriesFrom = addMonths(today, -5, 1);
    const statements = `v1/statements?from=${month.from}&to=${year + 2}-12-31&includePending=true&includeOpeningDebtTargets=true`;
    const legacy = ["v1/accounts", "v1/categories", `v1/transactions?from=0001-01-01&to=${today}`, statements, "v1/institutions",
      `v1/expense-forecasts?${report}&includePending=true`, `v1/reports/summary?${report}`, `v1/reports/categories?${report}`, `v1/reports/monthly-series?from=${seriesFrom}&to=${today}`];
    const routes: Record<string, Awaited<ReturnType<typeof measure>>> = {};
    for (const route of [...legacy, `v1/transactions?${report}`, `v1/reports/spending?${report}`, `v1/reports/trends?from=${seriesFrom}&to=${today}`, `v1/reports/daily-spending?${report}`]) {
      routes[route] = await measure(() => get(route));
    }
    const combined = [`v1/workspace?${report}&statementsTo=${year + 2}-12-31&latestTransactions=8`, `v1/workspace?${report}&includeTransactions=true`,
      `v1/reports/dashboard?${report}&seriesFrom=${seriesFrom}`, `v1/reports/details?${report}&trendsFrom=${seriesFrom}`, `v1/overview?${report}`];
    // An older checkout answers 404 to these.
    for (const route of combined) if (await get(route).then(() => true, () => false)) routes[route] = await measure(() => get(route));

    const requireMcp = createRequire(path.join(root, "apps/mcp/package.json"));
    const { Client } = await import(requireMcp.resolve("@modelcontextprotocol/sdk/client/index.js"));
    const { StreamableHTTPClientTransport } = await import(requireMcp.resolve("@modelcontextprotocol/sdk/client/streamableHttp.js"));
    const client = new Client({ name: "benchmark", version: "1.0.0" });
    await client.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${mcpPort}/mcp`), { requestInit: { headers: { authorization: `Bearer ${hermesToken}` } } }));
    const { tools } = await client.listTools() as { tools: { name: string }[] };
    const call = async (name: string, input: Record<string, unknown> = {}) => {
      const result = await client.callTool({ name, arguments: input }) as { isError?: boolean; content: { text: string }[] };
      assert.ok(!result.isError, `${name}: ${result.content[0]?.text}`);
      return Buffer.byteLength(result.content[0]!.text);
    };
    const analysis: [string, Record<string, unknown>?][] = [["get_dashboard_preferences"], ["get_accounts"], ["get_monthly_summary", month], ["get_category_report", month],
      ["get_monthly_series", { from: seriesFrom, to: today }], ["get_statements", { ...month, includePending: true }], ["get_expense_forecasts", { ...month, includePending: true }], ["get_transactions", month]];
    const mcpTools: Record<string, Awaited<ReturnType<typeof measure>>> = { "tools/list": await measure(async () => Buffer.byteLength(JSON.stringify(await client.listTools()))) };
    for (const [name, input] of analysis) mcpTools[name] = await measure(() => call(name, input));
    // An agent reads one result before asking for the next, so the separate tools run in sequence.
    const separate = { calls: analysis.length, ...await measure(async () => { let bytes = 0; for (const [name, input] of analysis) bytes += await call(name, input); return bytes; }) };
    const hasOverview = tools.some(tool => tool.name === "get_financial_overview");
    const overview = hasOverview ? { calls: 1, ...await measure(() => call("get_financial_overview")) } : null;
    const overviewAndHistory = hasOverview ? { calls: 1, ...await measure(() => call("get_financial_overview", { includeTransactions: true })) } : null;
    await client.close();

    const result = { root: path.basename(root), today, samples, routes, mcp: { tools: mcpTools, analysis: { separate, overview, overviewAndHistory } }, dashboard: await dashboard(origin, samples, queries) };
    if (values.output) await writeFile(values.output, `${JSON.stringify(result, null, 2)}\n`);
    const row = ([name, value]: [string, { p50Ms: number; p95Ms: number; bytes: number; queries: number | null } | null]) => value && {
      name: name.replace(/\?.*from=(\S{10}).*/, "?from=$1…"), "p50 ms": +value.p50Ms.toFixed(1), "p95 ms": +value.p95Ms.toFixed(1), KB: +(value.bytes / 1024).toFixed(1), SQL: value.queries };
    console.table(Object.entries(routes).map(row));
    console.table([...Object.entries(mcpTools), ["análise em etapas", separate] as const, ["visão geral em uma chamada", overview] as const, ["visão geral e lançamentos", overviewAndHistory] as const].map(entry => row(entry as never)).filter(Boolean));
    if (result.dashboard) console.table(result.dashboard);
    return result;
  } finally {
    web.kill(); mcp.kill();
    await admin.pool.end();
  }
}

/**
 * Opens the panel in a real browser and reads the clock inside the page, from the start of the navigation.
 * `visible`: content in place of the skeletons, and never before the first paint.
 * `ready`: visible, interactive, charts drawn and no API request pending.
 * KB adds the HTML document to the API answers, since a page may arrive with its data.
 */
async function dashboard(origin: string, samples: number, queries: (work: () => Promise<unknown>) => Promise<number | null>) {
  if (!process.env.PLAYWRIGHT_MODULE) return null;
  const { chromium } = createRequire(process.env.PLAYWRIGHT_MODULE)(path.dirname(process.env.PLAYWRIGHT_MODULE));
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_EXECUTABLE, headless: true });
  try {
    const context = await browser.newContext({ locale: "pt-BR", timezoneId: "America/Sao_Paulo" });
    const login = await context.request.post(`${origin}/api/auth/login`, { headers: { origin, "content-type": "application/json", "x-request-id": randomUUID() }, data: { username: "owner", password: ownerPassword } });
    assert.equal(login.status(), 200, "login do benchmark");
    if (checking) await context.addInitScript({ content: fixedClock(checkNow) });
    // Plain text: tsx would add helpers that do not exist in the page.
    await context.addInitScript({ content: `
      const marks = window.benchmark = { visible: 0, drawn: 0 };
      requestAnimationFrame(function check() {
        const main = document.querySelector("main");
        const filled = document.readyState !== "loading" && main && main.querySelector("h1, h2") && !document.querySelector("[data-slot=skeleton]");
        if (filled) marks.visible ||= performance.now();
        // React marks an element with its props once it answers to events.
        if (filled && Object.keys(main).some(key => key.startsWith("__reactProps")) && document.querySelectorAll("[data-chart]").length >= ({ "/": 2, "/investments": 1, "/reports": 7 }[location.pathname] ?? 0) && [...document.querySelectorAll("[data-chart]")].every(chart => chart.querySelector("svg"))) marks.drawn ||= performance.now();
        if (!marks.drawn) requestAnimationFrame(check);
      });` });
    const open = async (route: string) => {
      const page = await context.newPage();
      let active = 0, calls = 0, bytes = 0, quietSince = performance.now();
      const kind = (url: string) => { const { pathname } = new URL(url); return pathname === "/api/events" ? null : pathname.startsWith("/api/") ? "api" : pathname === route ? "page" : null; };
      page.on("request", (request: { url(): string }) => { if (kind(request.url()) === "api") { active++; calls++; } });
      page.on("requestfailed", (request: { url(): string }) => { if (kind(request.url()) === "api") { active--; quietSince = performance.now(); } });
      page.on("response", async (response: { url(): string; body(): Promise<Buffer>; request(): { isNavigationRequest(): boolean } }) => {
        const type = kind(response.url());
        if (!type || (type === "page" && !response.request().isNavigationRequest())) return;
        bytes += await response.body().then(body => body.length, () => 0);
        if (type === "api") { active--; quietSince = performance.now(); }
      });
      await page.goto(`${origin}${route}`, { waitUntil: "commit" });
      await page.waitForFunction(() => (window as unknown as { benchmark: { drawn: number } }).benchmark.drawn > 0);
      // The event stream may ask for a refresh 150 ms after connecting; wait past it.
      const drawnAt = performance.now();
      while (active > 0 || performance.now() - Math.max(quietSince, drawnAt) < 600) await delay(10);
      const { visible, drawn, painted, lastAnswer } = await page.evaluate(() => ({ ...(window as unknown as { benchmark: { visible: number; drawn: number } }).benchmark,
        painted: performance.getEntriesByName("first-contentful-paint")[0]?.startTime ?? 0,
        lastAnswer: Math.max(0, ...performance.getEntriesByType("resource").filter(entry => entry.name.includes("/api/") && !entry.name.endsWith("/api/events")).map(entry => (entry as PerformanceResourceTiming).responseEnd)) }));
      await page.close();
      return { visibleMs: Math.max(visible, painted), readyMs: Math.max(drawn, lastAnswer), calls, bytes };
    };
    // Everything the HTML asks for, which is what the screen needs to open. Other blocks load later, in the background.
    const document = async (route: string) => {
      const html = await (await context.request.get(`${origin}${route}`)).text();
      let scripts = 0;
      for (const file of new Set(html.match(/(?<=(?:src|href)=")\/_next\/[^"]+\.js/g))) scripts += (await (await context.request.get(`${origin}${file}`)).body()).length;
      return { html: +(Buffer.byteLength(html) / 1024).toFixed(1), scripts: +(scripts / 1024).toFixed(1) };
    };
    const pages: Record<string, { visibleP50Ms: number; visibleP95Ms: number; readyP50Ms: number; readyP95Ms: number; calls: number; KB: number; SQL: number | null; HTML: number; JS: number }> = {};
    for (const route of ["/", "/entries", "/accounts", "/statements", "/investments", "/reports"]) {
      // The browser sometimes discards a body before it is read, so the size is the largest one seen.
      const visible: number[] = [], ready: number[] = [];
      let result = await open(route), bytes = result.bytes;
      for (let index = 0; index < samples; index++) { result = await open(route); visible.push(result.visibleMs); ready.push(result.readyMs); bytes = Math.max(bytes, result.bytes); }
      const { html, scripts } = await document(route);
      pages[route] = { visibleP50Ms: +percentile(visible, 0.5).toFixed(1), visibleP95Ms: +percentile(visible, 0.95).toFixed(1), readyP50Ms: +percentile(ready, 0.5).toFixed(1), readyP95Ms: +percentile(ready, 0.95).toFixed(1),
        calls: result.calls, KB: +(bytes / 1024).toFixed(1), SQL: await queries(() => open(route)), HTML: html, JS: scripts };
    }
    return pages;
  } finally { await browser.close(); }
}

/** Only counts, never time: the same code gives the same result on any machine. */
async function check() {
  if (!process.env.PLAYWRIGHT_MODULE) throw new Error("Defina PLAYWRIGHT_MODULE com o package.json do playwright-core. Sem o navegador, as chamadas das telas não são verificadas.");
  await seed(24);
  const { routes, mcp, dashboard: screens } = await run();
  const kb = (bytes: number) => +(bytes / 1024).toFixed(1);
  const measured: Measures = {};
  for (const [name, value] of Object.entries(screens!)) measured[`tela ${name}`] = { calls: value.calls, sql: value.SQL!, htmlKb: value.HTML, scriptKb: value.JS };
  for (const [name, value] of Object.entries(routes)) measured[`rota ${name}`] = { sql: value.queries!, kb: kb(value.bytes) };
  for (const [name, value] of Object.entries(mcp.tools)) measured[`mcp ${name}`] = { sql: value.queries!, kb: kb(value.bytes) };
  for (const [name, value] of [["visão geral", mcp.analysis.overview], ["visão geral com lançamentos", mcp.analysis.overviewAndHistory]] as const) if (value) measured[`mcp ${name}`] = { calls: value.calls, sql: value.queries!, kb: kb(value.bytes) };
  if (Object.values(measured).some(value => value.sql === null)) throw new Error("Ative pg_stat_statements em shared_preload_libraries para contar as consultas SQL.");

  const file = new URL("./performance-budgets.json", import.meta.url);
  const budgets = JSON.parse(await readFile(file, "utf8")) as Budgets;
  if (values.update) {
    await writeFile(file, `${JSON.stringify({ ...budgets, reference: measured }, null, 2)}\n`);
    console.log("Referência atualizada. Explique no PR o motivo de cada aumento.");
    return;
  }
  const failures = compareWithBudgets(measured, budgets);
  if (failures.length) { console.error(`Desempenho fora do limite:\n- ${failures.join("\n- ")}`); process.exitCode = 1; }
  else console.log(`Desempenho dentro dos limites: ${Object.values(measured).reduce((sum, value) => sum + Object.keys(value).length, 0)} medidas.`);
}

if (checking) await check();
else if (positionals[0] === "seed") await seed(Number(values.months));
else if (positionals[0] === "run") await run();
else throw new Error("Use check, seed ou run.");
