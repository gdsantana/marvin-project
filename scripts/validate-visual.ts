import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { BrowserContext, Page, Route } from "playwright";
import { interceptCombinedRoutes } from "./combined-routes.cjs";

const help = `Validação visual P1–P5 com API integralmente interceptada.
Pré-requisitos: servidor Next.js isolado já iniciado, sem banco pessoal nem secrets reais;
o servidor inicia um scheduler financeiro, portanto use somente ambiente descartável.
Playwright externo e Chromium compatível devem estar instalados; nenhuma dependência é adicionada.
Execução na raiz:
VISUAL_ISOLATED=1 PLAYWRIGHT_MODULE=/caminho/node_modules/playwright/package.json CHROMIUM_EXECUTABLE=/usr/bin/chromium VISUAL_BASE_URL=http://127.0.0.1:3000 pnpm --filter @finance/web exec tsx ../../scripts/validate-visual.ts
--help não abre navegador nem acessa servidor. --self-check verifica somente fixtures.
--entries verifica apenas Transações em quatro larguras.
--statements verifica Faturas e seus diálogos em quatro larguras.
--scenario=<nome> executa um único cenário do roteiro completo.
VISUAL_ISOLATED=1 é obrigatório para execução de navegador.
Evidências sintéticas são gravadas em diretório temporário informado ao terminar.
O roteiro não inicia servidor, PostgreSQL, migrations ou testes financeiros.
Falhas são agregadas por cenário e retornam exit code 1.
Inspeção visual, contraste WCAG e leitor de tela continuam manuais.`;

const ids = Array.from({ length: 10 }, (_, i) => `00000000-0000-4000-8000-${String(i + 1).padStart(12, "0")}`);
const accounts = [
  { id: ids[0], name: "Conta sintética BRL", type: "checking", currency: "BRL", balanceMinor: "900719925474099301" },
  { id: ids[1], name: "Conta sintética BRL secundária", type: "checking", currency: "BRL", balanceMinor: "23456" },
  { id: ids[2], name: "Cartão sintético", type: "credit_card", currency: "BRL", balanceMinor: "-10001", availableCreditMinor: "89999" },
  { id: ids[9], name: "Reserva sintética BRL", type: "savings", currency: "BRL", balanceMinor: "1100" },
];
const entry = (accountIndex: number, amountMinor: string) => ({ accountId: accounts[accountIndex]!.id, accountName: accounts[accountIndex]!.name, accountType: accounts[accountIndex]!.type, amountMinor, currency: accounts[accountIndex]!.currency });
const transactions = [
  { id: ids[3], kind: "income", description: "Receita sintética", occurredOn: "2026-10-10", reviewStatus: "confirmed", canReverse: true, reversedByTransactionIds: [], entries: [entry(0, "12345")] },
  { id: ids[4], kind: "expense", description: "Despesa sintética com descrição extensa " + "contexto ".repeat(16), occurredOn: "2026-10-11", paymentMethod: "pix", reviewStatus: "confirmed", canReverse: true, entries: [entry(0, "-6789")], allocations: [{ categoryId: ids[7], categoryName: "Categoria sintética", amountMinor: "-6789" }] },
  { id: ids[5], kind: "transfer", description: "Transferência própria sintética", occurredOn: "2026-10-12", reviewStatus: "confirmed", canReverse: true, entries: [entry(0, "-1100"), entry(3, "1100")] },
  { id: ids[6], kind: "transfer", description: "Pagamento de fatura sintético", occurredOn: "2026-10-13", reviewStatus: "confirmed", canReverse: false, entries: [entry(0, "-2200"), entry(2, "2200")] },
];
const fixtures: Record<string, unknown> = {
  "/api/v1/accounts": accounts,
  "/api/v1/reports/categories": [{ currency: "BRL", categoryId: ids[7], categoryName: "Categoria sintética", incomeMinor: "0", expenseMinor: "6789", netMinor: "-6789" }],
  "/api/v1/categories": [{ id: ids[7], name: "Categoria sintética", type: "expense", isArchived: false }],
  "/api/v1/transactions": [...transactions, { ...transactions[1], id: "cancelled-original", description: "Lançamento cancelado sintético", reversedByTransactionIds: ["cancelled-reversal"], canReverse: false }, { ...transactions[1], id: "cancelled-reversal", description: "Compensação sintética", kind: "adjustment", reversalOfTransactionId: "cancelled-original", canReverse: false }],
  "/api/v1/institutions": [{ id: ids[8], name: "Instituição sintética" }],
  "/api/v1/statements": ["open", "partially_paid"].map((status, i) => ({ id: `10000000-0000-4000-8000-00000000000${i}`, cardAccountId: ids[2], cardAccountName: "Cartão sintético", currency: "BRL", dueOn: "2026-11-10", status, remainingMinor: "10001", items: [] })),
  "/api/v1/expense-forecasts": [{ id: "20000000-0000-4000-8000-000000000000", accountId: ids[0], expectedOn: "2026-11-01", amountMinor: "3333", categoryId: ids[7], description: "Previsão sintética", currency: "BRL", status: "projected", realizedTransactionId: null, createdAt: "2026-10-01T12:00:00Z" }],
  "/api/integrations/pluggy/settings": { clientId: null, configured: false, reconciliationEnabled: false, fromOn: null, lastRunAt: null },
  "/api/v1/cards/settings": { accountId: ids[2], creditLimitMinor: "100000", closingDay: 25, dueDay: 10, billingTimezone: "America/Sao_Paulo", billingMode: "manual" },
};
const summary = (url: URL, income = "12345") => ({ from: url.searchParams.get("from"), to: url.searchParams.get("to"), balancesByCurrency: { BRL: "900719925474099301" }, incomeMinorByCurrency: { BRL: income }, expenseMinorByCurrency: { BRL: "6789" } });
const json = (route: Route, data: unknown, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify({ ok: status < 400, data }) });
type WriteAttempt = { path: string; body: Record<string, unknown>; key: string | undefined; csrf: string | undefined };
type State = { authenticated: boolean; empty: boolean; failReport: boolean; writes: WriteAttempt[]; previews: Record<string, unknown>[]; unexpected: string[]; reportHook?: (route: Route, url: URL) => Promise<void> };

async function intercept(context: BrowserContext): Promise<State> {
  const state: State = { authenticated: true, empty: false, failReport: false, writes: [], previews: [], unexpected: [] };
  await context.route("**/*", async route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== new URL(process.env.VISUAL_BASE_URL!).origin) return route.abort();
    if (!url.pathname.startsWith("/api/")) return route.continue();
    if (url.pathname === "/api/events") return route.fulfill({ status: 204 });
    if (url.pathname === "/api/auth/session") {
      if (request.method() === "DELETE") state.authenticated = false;
      return json(route, { authenticated: state.authenticated, csrfToken: "synthetic-csrf" });
    }
    if (url.pathname === "/api/auth/login") {
      state.authenticated = true;
      return json(route, { authenticated: true });
    }
    if (request.method() === "GET" && url.pathname === "/api/v1/reports/spending") {
      return route.fulfill({ json: { ok: true, data: {
        categories: state.empty ? [] : [{ categoryId: ids[7], categoryName: "Categoria sintética", amountMinor: "6789" }],
        paymentMethods: state.empty ? [] : [{ method: "pix", amountMinor: "6789" }],
      } } });
    }
    if (request.method() === "GET" && ["/api/v1/reports/summary", "/api/v1/reports/monthly-series"].includes(url.pathname)) {
      if (state.reportHook && url.pathname.endsWith("/summary")) return state.reportHook(route, url);
      if (state.failReport) return route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ ok: false, error: { code: "UNAVAILABLE", message: "Não foi possível carregar os dados. Tente novamente." } }) });
      const data = state.empty ? { ...summary(url), balancesByCurrency: {}, incomeMinorByCurrency: {}, expenseMinorByCurrency: {} } : summary(url);
      return json(route, url.pathname.endsWith("/monthly-series") ? [data, { ...data, from: "2026-08-01", to: "2026-08-31", incomeMinorByCurrency: {}, expenseMinorByCurrency: {} }] : data);
    }
    if (request.method() === "GET" && ["/api/v1/reports/trends", "/api/v1/reports/daily-spending"].includes(url.pathname)) {
      if (state.failReport) return route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ ok: false, error: { code: "UNAVAILABLE", message: "Não foi possível carregar os dados. Tente novamente." } }) });
      const to = url.searchParams.get("to")!;
      const data = url.pathname.endsWith("/trends")
        ? [{ from: `${to.slice(0, 7)}-01`, to, categories: state.empty ? [] : fixtures["/api/v1/reports/categories"] }]
        : state.empty ? [] : [{ date: url.searchParams.get("from"), expenseMinor: "6789" }];
      return route.fulfill({ json: { ok: true, data } });
    }
    if (request.method() === "GET" && url.pathname in fixtures) return json(route, state.empty && Array.isArray(fixtures[url.pathname]) ? [] : fixtures[url.pathname]);
    if (request.method() === "POST" && url.pathname === "/api/v1/transactions/preview") {
      const body = request.postDataJSON();
      state.previews.push(body);
      assert.equal(request.headers()["x-csrf-token"], "synthetic-csrf");
      return json(route, { entries: [{ accountId: ids[0], amountMinor: body.amountMinor }], allocations: [] });
    }
    if (request.method() === "POST" && url.pathname === "/api/v1/transactions/income") {
      state.writes.push({ path: url.pathname, body: request.postDataJSON(), key: request.headers()["idempotency-key"], csrf: request.headers()["x-csrf-token"] });
      if (state.writes.length === 1) return route.abort("connectionreset");
      return json(route, { transactionId: ids[3] });
    }
    state.unexpected.push(`${request.method()} ${url.pathname}`);
    return route.fulfill({ status: 501, contentType: "application/json", body: JSON.stringify({ ok: false, error: { message: "Fixture ausente" } }) });
  });
  await interceptCombinedRoutes(context);
  return state;
}

async function visibleText(page: Page, text: string) {
  await page.getByText(text, { exact: true }).filter({ visible: true }).first().waitFor({ state: "visible" });
}

const newTransaction = (page: Page) => page.getByRole("button", { name: "Nova transação", exact: true });

/** Below 768 px, routes outside the bottom bar are reached through "Mais opções". */
async function navigationLink(page: Page, route: string) {
  const link = page.locator(`nav a[href="${route}"]:visible`).first();
  if (page.viewportSize()!.width < 768 && !["/", "/entries", "/reports"].includes(route)) {
    const more = page.getByRole("button", { name: "Mais opções", exact: true });
    if (await more.getAttribute("aria-expanded") === "false") await more.click();
  }
  await link.waitFor();
  return link;
}

async function noOverflow(page: Page) {
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), "Rolagem horizontal na página");
}

async function appearance(page: Page) {
  const result = await page.evaluate(() => {
    const root = getComputedStyle(document.documentElement);
    return { dark: document.documentElement.classList.contains("dark"), scheme: root.colorScheme, missing: ["background", "foreground", "card", "card-foreground", "primary", "primary-foreground", "muted", "muted-foreground", "border", "input", "ring"].filter(token => !root.getPropertyValue(`--${token}`).trim()) };
  });
  assert(result.dark, "P1: raiz sem .dark");
  assert.equal(result.scheme, "dark", "P1: color-scheme");
  assert.deepEqual(result.missing, [], "P1: papéis semânticos ausentes");
  assert.equal(await page.getByRole("button", { name: /tema|aparência/i }).count(), 0);
}

async function controls(page: Page) {
  for (const role of ["button", "link", "textbox", "combobox", "spinbutton"] as const) {
    for (const control of await page.getByRole(role).all()) {
      if (await control.isVisible()) assert((await control.ariaSnapshot()).match(/^- \w+ "[^"\n]+"/), `P4: ${role} sem nome acessível`);
    }
  }
  const excessiveMotion = await page.evaluate(() => [...document.querySelectorAll("*")].filter(element => {
    const style = getComputedStyle(element);
    const animationLimit = style.animationName === "page-enter" ? 0.15 : 0.01;
    return style.animationDuration.split(",").some(duration => parseFloat(duration) > animationLimit)
      || style.transitionDuration.split(",").some(duration => parseFloat(duration) > 0.01);
  }).length);
  assert.equal(excessiveMotion, 0, "P4: movimento não reduzido");
  await noOverflow(page);
}

async function dialogCheck(page: Page, title: string, screenshotPath: string) {
  const dialog = page.getByRole("dialog", { name: title, exact: true });
  await dialog.waitFor();
  await page.waitForFunction(() => document.querySelector('[role="dialog"]')?.contains(document.activeElement), null, { timeout: 1000 });
  assert(await dialog.evaluate(element => element.contains(document.activeElement)), "P4: foco inicial fora do diálogo");
  const box = await dialog.boundingBox();
  assert(box && box.x >= 0 && box.y >= 0 && box.x + box.width <= page.viewportSize()!.width + 1 && box.y + box.height <= page.viewportSize()!.height + 1, "P4: diálogo fora da viewport");
  const focusable = dialog.locator('button:not(:disabled),input:not(:disabled),select:not(:disabled),textarea:not(:disabled),a[href]');
  await focusable.last().focus();
  await page.keyboard.press("Tab");
  await page.waitForFunction(() => document.querySelector('[role="dialog"]')?.contains(document.activeElement), null, { timeout: 1000 });
  assert(await dialog.evaluate(element => element.contains(document.activeElement)), `P4: Tab saiu do diálogo ${title}: ${await page.evaluate(() => document.activeElement?.outerHTML)}`);
  assert(await page.evaluate(() => {
    const element = document.activeElement;
    if (!element?.matches(":focus-visible")) return false;
    const style = getComputedStyle(element);
    return (style.outlineStyle !== "none" && parseFloat(style.outlineWidth) > 0) || style.boxShadow !== "none";
  }), "P4: foco de teclado sem indicador visível");
  await focusable.first().focus();
  await page.keyboard.press("Shift+Tab");
  await page.waitForFunction(() => document.querySelector('[role="dialog"]')?.contains(document.activeElement), null, { timeout: 1000 });
  assert(await dialog.evaluate(element => element.contains(document.activeElement)), `P4: Shift+Tab saiu do diálogo ${title}: ${await page.evaluate(() => document.activeElement?.outerHTML)}`);
  await controls(page);
  await page.screenshot({ path: screenshotPath, fullPage: true });
  await appearance(page);
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden" });
  assert(await page.evaluate(() => document.activeElement !== document.body && document.activeElement?.isConnected), "P4: foco não restaurado");
}

async function main() {
  if (process.argv.includes("--help")) { console.log(help); return; }
  assert.equal(new Set(ids).size, ids.length);
  assert.equal(transactions.filter(transaction => transaction.kind === "transfer").length, 2);
  assert.equal(BigInt(accounts[0]!.balanceMinor).toString(), "900719925474099301");
  for (const transaction of transactions.filter(transaction => transaction.kind === "transfer")) {
    assert.equal(transaction.entries.reduce((total, item) => total + BigInt(item.amountMinor), 0n), 0n);
    assert.equal(new Set(transaction.entries.map(item => item.currency)).size, 1);
  }
  if (process.argv.includes("--self-check")) { console.log("Fixtures: OK; navegador e aplicação não executados."); return; }
  assert.equal(process.env.VISUAL_ISOLATED, "1", help);
  assert(process.env.PLAYWRIGHT_MODULE && process.env.VISUAL_BASE_URL, help);
  const base = new URL(process.env.VISUAL_BASE_URL);
  assert(["localhost", "127.0.0.1", "[::1]"].includes(base.hostname) && base.protocol === "http:" && base.pathname === "/" && !base.username && !base.password && !base.search && !base.hash, "Use origem HTTP local de ambiente descartável");
  const { chromium } = createRequire(resolve(process.env.PLAYWRIGHT_MODULE))("playwright") as typeof import("playwright");
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_EXECUTABLE });
  const output = await mkdtemp(join(tmpdir(), "marvin-visual-"));
  const results: { scenario: string; passed: boolean; error?: string }[] = [];
  const routes = ["/", "/accounts", "/cards", "/entries", "/statements", "/reports"];
  const entriesOnly = process.argv.includes("--entries");
  if (entriesOnly || process.argv.includes("--audit")) {
    const viewports = entriesOnly
      ? [{ width: 320, height: 740 }, { width: 390, height: 844 }, { width: 768, height: 844 }, { width: 1647, height: 866 }]
      : [{ width: 390, height: 844 }, { width: 1440, height: 900 }];
    try {
      for (const viewport of viewports) {
        const context = await browser.newContext({ viewport, colorScheme: "dark", timezoneId: "America/Sao_Paulo", locale: "pt-BR", reducedMotion: "reduce" });
        const state = await intercept(context);
        const page = await context.newPage();
        const errors: string[] = [];
        page.on("pageerror", error => errors.push(error.message));
        for (const route of entriesOnly ? ["/entries"] : routes) {
          await page.goto(`${base.origin}${route}`);
          await page.locator("#main-content").waitFor();
          await visibleText(page, route === "/reports" ? "R$ 123,45" : route === "/entries" ? "Receita sintética" : route === "/cards" || route === "/statements" ? "Cartão sintético" : route === "/accounts" ? "Conta sintética BRL" : "R$ 9.007.199.254.740.993,01");
          assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${route}: rolagem horizontal`);
          await page.screenshot({ path: join(output, `${viewport.width}-audit-${route.slice(1) || "overview"}.png`), fullPage: true });
          if (route === "/entries") {
            const firstRow = page.locator("[data-transaction-id]:visible").first();
            const firstRowBox = await firstRow.boundingBox();
            assert(firstRowBox && firstRowBox.y < (viewport.width >= 1280 ? 280 : 320), "Os primeiros lançamentos devem aparecer no topo da tela");
            const lastRowBox = await page.locator("[data-transaction-id]:visible").last().boundingBox();
            const forecastBox = await page.locator("#previsoes").boundingBox();
            assert(lastRowBox && forecastBox && forecastBox.y - lastRowBox.y - lastRowBox.height < 48, "As previsões devem vir logo depois dos lançamentos");
            console.log(`${viewport.width}px: primeiro lançamento em y=${Math.round(firstRowBox.y)}px`);
            const filters = page.getByRole("button", { name: /^Filtros/ });
            await filters.click();
            const filtersPanel = page.getByRole("dialog", { name: "Filtros de transações" });
            const toggle = filtersPanel.getByLabel("Mostrar cancelados");
            assert.equal(await page.getByText("Lançamento cancelado sintético", { exact: true }).count(), 0);
            await toggle.check(); assert(await toggle.isChecked());
            await page.getByText("Lançamento cancelado sintético", { exact: true }).filter({ visible: true }).first().waitFor();
            await filtersPanel.getByRole("combobox", { name: "Filtrar por conta" }).selectOption(ids[0]);
            await filtersPanel.getByRole("combobox", { name: "Filtrar por categoria" }).selectOption(ids[7]);
            await page.screenshot({ path: join(output, `${viewport.width}-entries-filters.png`) });
            await page.keyboard.press("Escape");
            await filtersPanel.waitFor({ state: "hidden" });
            assert.match(await filters.textContent() ?? "", /3$/);
            assert.equal(await page.getByRole("group", { name: "Filtros ativos" }).getByRole("button").count(), 3);
            await filters.click();
            await filtersPanel.getByRole("button", { name: "Limpar filtros" }).click();
            await filtersPanel.waitFor({ state: "hidden" });
            assert.equal(await page.getByText("Lançamento cancelado sintético", { exact: true }).count(), 0);
            const period = page.getByRole("banner").getByRole("combobox", { name: "Período das transações" });
            const previous = page.getByRole("button", { name: "Mês anterior", exact: true });
            const next = page.getByRole("button", { name: "Próximo mês", exact: true });
            assert.equal(await period.inputValue(), "month");
            await previous.click();
            assert.equal(await period.inputValue(), "last-month");
            await period.selectOption("edit-custom");
            const dates = page.getByRole("dialog", { name: "Período personalizado" });
            await dates.getByLabel("Data de início").fill("2025-10-26");
            await dates.getByLabel("Data de fim").fill("2025-11-04");
            const waitForRange = (resource: string) => page.waitForResponse(response => {
              const url = new URL(response.url());
              return url.pathname === `/api/v1/${resource}` && url.searchParams.get("from") === "2025-10-26" && url.searchParams.get("to") === "2025-11-04";
            });
            await Promise.all([waitForRange("transactions"), waitForRange("expense-forecasts"), dates.getByRole("button", { name: "Aplicar período" }).click()]);
            assert.equal(await period.inputValue(), "custom");
            assert(await previous.isDisabled() && await next.isDisabled());
            await dates.waitFor({ state: "hidden" });
            await page.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "Período das transações");
            assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
            await page.screenshot({ path: join(output, `${viewport.width}-entries-custom.png`) });
            await period.selectOption("edit-custom");
            await dates.getByLabel("Data de início").fill("2025-10-15");
            await page.keyboard.press("Escape");
            await dates.waitFor({ state: "hidden" });
            await period.selectOption("edit-custom");
            assert.equal(await dates.getByLabel("Data de início").inputValue(), "2025-10-26");
            await dates.getByRole("button", { name: "Cancelar", exact: true }).click();
            await period.selectOption("month");
            const income = page.locator(`[data-transaction-id="${ids[3]}"]:visible`);
            await income.locator("summary").click();
            assert.equal(await income.getByText("0", { exact: true }).count(), 0);
            const cancel = income.getByRole("button", { name: "Cancelar lançamento", exact: true });
            await cancel.click();
            await page.getByRole("dialog").waitFor();
            await page.getByRole("button", { name: "Fechar", exact: true }).first().click();
            await page.getByRole("link", { name: "Ver despesas previstas", exact: true }).click();
            await page.waitForURL(`${base.origin}/entries#previsoes`);
          }
          results.push({ scenario: `${viewport.width}-audit-${route}`, passed: true });
        }
        if (!entriesOnly && viewport.width < 768) {
          const more = page.getByRole("button", { name: "Mais opções", exact: true });
          const options = page.getByRole("navigation", { name: "Mais opções", exact: true });
          const accountsLink = options.getByRole("link", { name: "Contas", exact: true });
          await more.focus();
          await page.keyboard.press("Enter");
          await page.keyboard.press("Tab");
          assert(await accountsLink.evaluate(element => document.activeElement === element));
          await page.keyboard.press("Escape");
          await options.waitFor({ state: "hidden" });
          assert(await more.evaluate(element => document.activeElement === element));
          await page.keyboard.press("Enter");
          await accountsLink.click();
          await page.waitForURL(`${base.origin}/accounts`);
          await options.waitFor({ state: "hidden" });
          await more.click();
          assert.equal(await accountsLink.getAttribute("aria-current"), "page");
          await page.keyboard.press("Escape");
        } else if (!entriesOnly) {
          const header = page.getByRole("banner");
          const sidebar = page.getByRole("complementary");
          await page.setViewportSize({ width: 768, height: 500 });
          await page.waitForFunction(() => document.querySelector("aside")?.getBoundingClientRect().height === innerHeight);
          const sidebarBox = (await sidebar.boundingBox())!;
          assert.equal(sidebarBox.width, 192);
          const brand = sidebar.getByRole("link", { name: "Marvin Finanças", exact: true });
          const brandBox = (await brand.boundingBox())!;
          const headerBox = (await header.boundingBox())!;
          assert.equal(brandBox.width, sidebarBox.width - 1);
          assert.equal(brandBox.y + brandBox.height, headerBox.y + headerBox.height);
          const footer = sidebar.getByRole("navigation", { name: "Configurações e sessão" });
          assert.equal(await footer.getByRole("link", { name: "Configurações", exact: true }).getAttribute("href"), "/settings");
          assert.equal(await footer.evaluate(element => getComputedStyle(element).borderTopWidth), "0px");
          const signOutButton = footer.getByRole("button", { name: "Sair", exact: true });
          const signOut = (await signOutButton.boundingBox())!;
          assert(signOut.y + signOut.height <= 500);
          const operations = header.getByRole("combobox", { name: "Outras operações" });
          assert.deepEqual(await operations.locator("optgroup").evaluateAll(groups => groups.map(group => group.getAttribute("label"))), ["Transações", "Faturas", "Despesas previstas"]);
          assert.equal(await sidebar.getByRole("link", { name: "Nova transação", exact: true }).count(), 0);
          await page.goto(`${base.origin}/settings`);
          await page.getByRole("button", { name: "Nova conta ou cartão", exact: true }).click();
          await page.getByRole("dialog").waitFor();
          assert.equal(await page.locator('input[name="currency"]').inputValue(), "BRL");
          assert.equal(await page.getByRole("combobox", { name: "Moeda", exact: true }).count(), 0);
        }
        assert.deepEqual(state.unexpected, []); assert.deepEqual(errors, []);
        await context.close();
      }
      await writeFile(join(output, "results.json"), JSON.stringify(results, null, 2));
      console.log(`PASS: ${results.length} telas mobile/desktop; evidências em ${output}`);
    } finally { await browser.close(); }
    return;
  }

  const statementsOnly = process.argv.includes("--statements");
  const onlyScenario = process.argv.find(argument => argument.startsWith("--scenario="))?.slice("--scenario=".length);
  const viewports = statementsOnly
    ? [{ width: 320, height: 740 }, { width: 390, height: 844 }, { width: 768, height: 844 }, { width: 1902, height: 866 }]
    : [{ width: 390, height: 844 }, { width: 1440, height: 900 }];
  try {
    // Each scenario has its own browser context, so viewport and scheme combinations run side by side.
    await Promise.all(viewports.flatMap(viewport => ((statementsOnly ? ["dark"] : ["light", "dark"]) as ("light" | "dark")[]).map(async colorScheme => {
        async function scenario(name: string, run: (page: Page, state: State) => Promise<void>) {
          if (statementsOnly && !["P4-statement-adjustment", "statement-dialogs", "statement-period-layout"].includes(name)) return;
          if (onlyScenario && name !== onlyScenario) return;
          const label = `${viewport.width}-${colorScheme}-${name}`;
          const context = await browser.newContext({ viewport, colorScheme, reducedMotion: "reduce", locale: "pt-BR", timezoneId: "America/Sao_Paulo", serviceWorkers: "block" });
          const state = await intercept(context);
          const page = await context.newPage();
          page.setDefaultTimeout(7000);
          const errors: string[] = [];
          let result: (typeof results)[number] = { scenario: label, passed: false };
          page.on("pageerror", () => errors.push("Erro JavaScript na página"));
          try {
            await run(page, state);
            assert.deepEqual(state.unexpected, [], "Requisições sem fixture");
            assert.deepEqual(errors, [], "Erros de execução");
            result = { scenario: label, passed: true };
          } catch (error) {
            result = { scenario: label, passed: false, error: error instanceof Error ? error.message : "Falha desconhecida" };
          } finally {
            await page.screenshot({ path: join(output, `${label}.png`), fullPage: true }).catch(() => undefined);
            results.push(result);
            console.log(`${result.passed ? "PASS" : "FAIL"} ${result.scenario}${result.error ? `: ${result.error}` : ""}`);
            await context.close();
          }
        }
        for (const route of ["/login", ...routes]) await scenario(`P1-P4-${route === "/" ? "overview" : route.slice(1)}`, async page => {
          await page.goto(`${base.origin}${route}`);
          if (route === "/login") await page.getByLabel("Senha", { exact: true }).waitFor();
          else {
            if (route === "/reports") {
              await page.getByRole("banner").getByRole("combobox", { name: "Período do relatório" }).waitFor();
              await page.getByRole("heading", { name: "Gastos por meio de pagamento" }).waitFor();
              const wide = viewport.width >= 1280;
              assert.deepEqual(await page.locator("main h2, main h3").allTextContents(), [
                "Resumo do período", "Evolução mensal", "Ritmo de gastos", ...(wide ? ["Fluxo do dinheiro"] : []), "Gastos por categoria", "Categorias ao longo do tempo",
                ...(wide ? ["Detalhamento mensal"] : []), "Evolução do patrimônio", "Compromissos futuros", "Gastos por meio de pagamento",
              ]);
            } else await newTransaction(page).waitFor();
            if (viewport.width >= 768) await page.getByRole("combobox", { name: "Outras operações" }).waitFor();
            await visibleText(page, route === "/reports" ? "R$ 123,45" : route === "/entries" ? "Receita sintética" : route === "/cards" || route === "/statements" ? "Cartão sintético" : route === "/accounts" ? "Conta sintética BRL" : "R$ 9.007.199.254.740.993,01");
            for (const destination of routes) {
              const link = await navigationLink(page, destination);
              if (destination === route) assert.equal(await link.getAttribute("aria-current"), "page");
            }
          }
          await controls(page);
          await appearance(page);
        });
        await scenario("P4-navigation", async page => {
          await page.goto(base.origin);
          for (const destination of [...routes.slice(1), "/"]) {
            const link = await navigationLink(page, destination);
            await link.focus();
            await page.keyboard.press("Enter");
            await page.waitForURL(`${base.origin}${destination}`);
            await newTransaction(page).waitFor();
            assert.equal(await (await navigationLink(page, destination)).getAttribute("aria-current"), "page");
            await controls(page);
            await appearance(page);
          }
        });
        await scenario("P4-dialogs", async page => {
          await page.goto(`${base.origin}/entries`);
          await visibleText(page, "Receita sintética");
          await newTransaction(page).click();
          await dialogCheck(page, "Nova transação", join(output, `${viewport.width}-${colorScheme}-dialog-new.png`));
          if (viewport.width >= 768) {
            const trigger = page.getByRole("combobox", { name: "Outras operações" });
            const options = await trigger.locator("option").evaluateAll(elements => elements.filter((element): element is HTMLOptionElement => element instanceof HTMLOptionElement && !!element.value).map(element => ({ value: element.value, title: element.textContent! })));
            assert.equal(options.length, 10, "P4: inventário de ações mudou");
            for (const option of options) {
              await trigger.selectOption(option.value);
              const title = ["income", "expense"].includes(option.value) ? "Nova transação" : option.title;
              await dialogCheck(page, title, join(output, `${viewport.width}-${colorScheme}-dialog-${option.value}.png`));
            }
          }
          await page.locator(`[data-transaction-id="${ids[3]}"]:visible summary`).click();
          for (const [button, title] of [["Corrigir dados ou categoria", "Corrigir lançamento"], ["Cancelar lançamento", "Cancelar lançamento"], ["Marcar como paga", "Marcar como paga"], ["Cancelar", "Cancelar despesa prevista"]]) {
            await page.getByRole("button", { name: button, exact: true }).first().click();
            await dialogCheck(page, title!, join(output, `${viewport.width}-${colorScheme}-dialog-${title!.normalize("NFD").replace(/[^a-zA-Z]/g, "")}.png`));
          }
        });
        await scenario("quick-transaction-dialog", async (page, state) => {
          await page.route("**/api/v1/transactions/income", async route => {
            assert.equal(route.request().postDataJSON().amountMinor, "1842");
            await json(route, { transactionId: ids[3] }, 201);
          });
          await page.goto(`${base.origin}/reports`);
          await visibleText(page, "R$ 123,45");
          const trigger = page.getByRole("button", { name: "Nova transação", exact: true });
          await trigger.focus();
          await page.keyboard.press("Enter");
          const dialog = page.getByRole("dialog", { name: "Nova transação" });
          const amount = dialog.getByRole("textbox", { name: "Valor", exact: true });
          await amount.waitFor();
          assert.equal(new URL(page.url()).pathname, "/reports");
          await amount.fill("18,42");
          await dialog.getByRole("textbox", { name: "Descrição" }).fill("Receita no diálogo");
          await dialog.getByRole("button", { name: "Receita", exact: true }).click();
          assert.equal(await amount.inputValue(), "18,42");
          assert.equal(await dialog.getByRole("textbox", { name: "Descrição" }).inputValue(), "Receita no diálogo");
          await dialog.getByRole("combobox", { name: "Conta", exact: true }).selectOption(ids[0]!);
          await dialog.getByRole("button", { name: "Revisar transação", exact: true }).click();
          await dialog.getByRole("button", { name: "Confirmar e salvar" }).waitFor();
          assert.equal(state.previews.at(-1)?.amountMinor, "1842");
          await dialog.getByRole("button", { name: "Editar dados" }).click();
          await amount.waitFor();
          assert.equal(await amount.inputValue(), "18,42");
          await page.screenshot({ path: join(output, `quick-transaction-${viewport.width}-${colorScheme}.png`) });
          await dialog.getByRole("button", { name: "Revisar transação", exact: true }).click();
          await dialog.getByRole("button", { name: "Confirmar e salvar" }).click();
          await dialog.waitFor({ state: "hidden" });
          await visibleText(page, "Transação salva.");
          await page.waitForFunction(() => document.activeElement?.matches('button[aria-haspopup="dialog"]'));
          assert(await trigger.evaluate(element => element === document.activeElement));
          assert.equal(new URL(page.url()).pathname, "/reports");

          await page.goto(`${base.origin}/new`);
          await dialog.waitFor();
          await amount.waitFor();
          await page.locator('nav a[href="/entries"][aria-current="page"]').first().waitFor({ state: "attached" });
          await dialog.getByRole("button", { name: "Cancelar" }).click();
          await page.waitForURL(`${base.origin}/entries`);
          await dialog.waitFor({ state: "hidden" });
          await noOverflow(page);
        });
        await scenario("dialog-back-and-discard", async page => {
          await page.goto(`${base.origin}/reports`);
          await visibleText(page, "R$ 123,45");
          const depth = () => page.evaluate(() => history.state?.dialog !== undefined);
          const dialog = page.getByRole("dialog", { name: "Nova transação" });
          const discard = page.getByRole("alertdialog", { name: "Descartar o que você preencheu?" });
          const amount = dialog.getByRole("textbox", { name: "Valor", exact: true });
          const open = async () => {
            await newTransaction(page).click();
            await amount.waitFor();
            await page.waitForFunction(() => history.state?.dialog !== undefined);
          };
          await open();
          await page.goBack();
          await dialog.waitFor({ state: "hidden" });
          assert.equal(new URL(page.url()).pathname, "/reports", "Voltar deve fechar o diálogo, não sair da tela");
          await open();
          await amount.fill("18,42");
          await page.goBack();
          await discard.getByRole("button", { name: "Continuar editando" }).click();
          assert.equal(await amount.inputValue(), "18,42", "Voltar não pode apagar o que foi preenchido");
          await page.waitForFunction(() => history.state?.dialog !== undefined);
          await page.goBack();
          await discard.getByRole("button", { name: "Descartar", exact: true }).click();
          await dialog.waitFor({ state: "hidden" });
          assert.equal(new URL(page.url()).pathname, "/reports");
          assert.equal(await depth(), false, "O diálogo não pode deixar uma entrada no histórico");
        });
        await scenario("statement-period-layout", async page => {
          const [open, payable] = fixtures["/api/v1/statements"] as { id: string; status: string; remainingMinor: string }[];
          await page.route("**/api/v1/statements?*", route => {
            const { searchParams } = new URL(route.request().url());
            const rows = [
              { ...open, billedMinor: "10001", paidMinor: "0", openingDebtMinor: "8000" },
              { ...payable, cardAccountName: "Cartão sintético vencido", dueOn: "2025-11-08", status: "overdue" },
              { ...payable, id: ids[8], cardAccountName: "Cartão sintético com crédito", status: "paid", remainingMinor: "0", billedMinor: "5000", paidMinor: "5000", creditBalanceMinor: "1200" },
            ];
            return json(route, searchParams.get("from") === "2025-01-01" ? [] : rows);
          });
          await page.goto(base.origin, { timeout: 20_000 });
          const homePeriod = page.getByRole("combobox", { name: "Período do resumo" });
          await homePeriod.waitFor();
          const presets = await homePeriod.locator("option").evaluateAll(options => options.map(option => option.value));
          await page.goto(`${base.origin}/statements`);
          const period = page.getByRole("banner").getByRole("combobox", { name: "Período das faturas" });
          await period.waitFor();
          assert.deepEqual(await period.locator("option").evaluateAll(options => options.map(option => option.value)), [...presets, "edit-custom"]);
          const invoices = page.locator('[data-slot="card"]').filter({ has: page.getByRole("heading", { name: "Faturas dos cartões" }) });
          const first = invoices.getByRole("listitem").first();
          await first.getByText("Dívida inicial R$ 80,00", { exact: true }).waitFor();
          const box = await first.boundingBox();
          assert(box && box.y < 235, `A primeira fatura deve aparecer perto do cabeçalho (y=${box?.y})`);
          await invoices.getByText("R$ 12,00", { exact: true }).waitFor();
          assert.equal(await invoices.getByRole("listitem").filter({ hasText: "Cartão sintético com crédito" }).getByRole("button").count(), 0);
          await invoices.getByRole("region", { name: "Outras faturas pendentes" }).getByRole("listitem").filter({ hasText: "Cartão sintético vencido" }).waitFor();
          await noOverflow(page);
          await page.screenshot({ path: join(output, `${viewport.width}-${colorScheme}-statements.png`), fullPage: true });

          await page.getByRole("button", { name: "Mês anterior" }).click();
          assert.equal(await period.inputValue(), "last-month");
          await period.selectOption("edit-custom");
          const dates = page.getByRole("dialog", { name: "Período personalizado" });
          await dates.getByLabel("Data de início").fill("2025-01-01");
          await dates.getByLabel("Data de fim").fill("2025-01-31");
          const request = page.waitForResponse(response => {
            const url = new URL(response.url());
            return url.pathname === "/api/v1/statements" && url.searchParams.get("from") === "2025-01-01" &&
              url.searchParams.get("to") === "2025-01-31" && url.searchParams.get("includePending") === "true";
          });
          await dates.getByRole("button", { name: "Aplicar período" }).click();
          await request;
          assert.equal(await period.inputValue(), "custom");
          await page.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "Período das faturas");
          await invoices.getByText("Nenhuma fatura encontrada neste período.").waitFor();
          await noOverflow(page);
        });
        await scenario("P4-statement-adjustment", async page => {
          const first = { id: "10000000-0000-4000-8000-000000000010", cardAccountId: ids[2], cardAccountName: accounts[2]!.name, currency: "BRL", dueOn: "2026-11-10", status: "open", remainingMinor: "10001" };
          const secondCard = { ...accounts[2], id: "10000000-0000-4000-8000-000000000011", name: "Segundo cartão" };
          const second = { ...first, id: "10000000-0000-4000-8000-000000000012", cardAccountId: secondCard.id, cardAccountName: secondCard.name };
          await page.route("**/api/v1/accounts", route => json(route, [...accounts, secondCard]));
          await page.route("**/api/v1/statements?*", route => json(route, [first, second]));
          await page.goto(`${base.origin}/statements`);
          const openAdjustment = page.getByRole("button", { name: "Ajustar fatura", exact: true });
          await openAdjustment.click();
          const dialog = page.getByRole("dialog");
          const cards = dialog.locator('select[name="cardAccountId"]');
          const statements = dialog.locator('select[name="statementId"]');
          await statements.waitFor();
          assert.equal(await cards.inputValue(), first.cardAccountId);
          assert.deepEqual(await statements.locator("option").evaluateAll(options => options.map(option => option.getAttribute("value"))), ["", first.id]);
          await statements.selectOption(first.id);
          await cards.selectOption(secondCard.id);
          assert.deepEqual(await statements.locator("option").evaluateAll(options => options.map(option => option.getAttribute("value"))), ["", second.id]);
          assert.equal(await statements.inputValue(), "");
          await page.keyboard.press("Escape");
          await dialog.waitFor({ state: "hidden" });
        });
        await scenario("statement-dialogs", async page => {
          const [open, payable] = fixtures["/api/v1/statements"] as { id: string; status: string; remainingMinor: string }[];
          const paid = { ...payable!, id: ids[8], status: "paid", remainingMinor: "0" };
          let closed = false;
          await page.route("**/api/v1/statements?*", route => json(route, [{ ...open, closingOn: "2026-11-01", status: closed ? "closed" : "open" }, payable, paid]));
          await page.route("**/api/v1/statements/close", async route => {
            assert.deepEqual(route.request().postDataJSON(), { statementId: open!.id });
            closed = true;
            await json(route, { id: open!.id });
          });
          await page.route("**/api/v1/transactions/preview", async route => {
            assert.equal(route.request().postDataJSON().statementId, payable!.id);
            await json(route, { operation: "statement_payment", statementId: payable!.id, entries: [{ accountId: ids[0], amountMinor: "-1000" }, { accountId: ids[2], amountMinor: "1000" }], remainingStatementMinor: "9001" });
          });
          await page.goto(`${base.origin}/statements`);
          const close = page.getByRole("dialog", { name: "Fechar fatura" });
          const closeSubmit = close.getByRole("button", { name: "Fechar fatura", exact: true });
          if (viewport.width >= 768) {
            await page.getByRole("combobox", { name: "Outras operações" }).selectOption("close");
            await close.getByRole("combobox", { name: "Fatura" }).waitFor();
            assert(await closeSubmit.isDisabled());
            await page.keyboard.press("Escape");
            await close.waitFor({ state: "hidden" });
          }

          const openFromRow = page.getByRole("button", { name: /^Fechar fatura de/ });
          await openFromRow.click();
          assert.equal(await close.getByRole("combobox", { name: "Fatura" }).inputValue(), open!.id);
          assert.equal(await close.getByRole("combobox").count(), 1);
          assert.equal(await close.getByRole("textbox").count(), 0);
          await close.getByText("01/11/2026", { exact: true }).waitFor();
          await closeSubmit.click();
          await close.waitFor({ state: "hidden" });
          await visibleText(page, "Fatura fechada.");

          await page.getByRole("button", { name: /^Pagar fatura de/ }).nth(1).click();
          const payment = page.getByRole("dialog", { name: "Pagar fatura" });
          const picker = payment.getByRole("combobox", { name: "Fatura" });
          assert.equal(await picker.inputValue(), payable!.id);
          assert.deepEqual(await picker.locator("option").evaluateAll(options => options.map(option => option.value)), ["", open!.id, payable!.id]);
          await payment.getByText("R$ 100,01", { exact: true }).waitFor();
          assert(!(await payment.getByLabel("Data de postagem").isVisible()));
          await payment.getByRole("textbox", { name: "Valor do pagamento" }).fill("10,00");
          await payment.getByRole("combobox", { name: "Conta de origem" }).selectOption(ids[0]!);
          await payment.getByRole("textbox", { name: "Descrição" }).fill("Pagamento sintético");
          const review = payment.getByRole("button", { name: "Revisar pagamento" });
          const body = payment.locator('[data-slot="action-dialog-body"]');
          await body.evaluate(element => { element.scrollTop = 0; });
          await review.waitFor();
          const box = await review.boundingBox();
          assert(box && box.y + box.height <= viewport.height, "Botão do diálogo fora da viewport");
          await review.click();
          await payment.getByText(/Saldo restante da fatura/).waitFor();
          await payment.getByRole("button", { name: "Editar dados" }).click();
          assert.equal(await payment.getByRole("textbox", { name: "Valor do pagamento" }).inputValue(), "10,00");
          await page.keyboard.press("Escape");
          await payment.waitFor({ state: "hidden" });
          await noOverflow(page);
        });
        await scenario("reports-categories-commitments", async page => {
          // The server renders period labels with the real date, so fixtures follow it instead of freezing the browser clock.
          const day = (offset: number) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(Date.now() + offset * 86_400_000);
          const [year, month] = day(0).split("-").map(Number) as [number, number];
          const currentMonth = `${day(0).slice(0, 7)}-01`;
          const previousMonth = new Date(Date.UTC(year, month - 2, 1)).toISOString().slice(0, 10);
          const currentMonthEnd = new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);
          const previousYear = `${year - 1}-01-01`;
          const requestedPeriods = new Set<string>();
          await page.route("**/api/v1/reports/categories?*", async route => {
            const from = new URL(route.request().url()).searchParams.get("from")!;
            requestedPeriods.add(from);
            const categories = fixtures["/api/v1/reports/categories"] as { expenseMinor: string }[];
            await route.fulfill({ json: { ok: true, data: categories.map(category => ({ ...category, expenseMinor: [previousMonth, previousYear].includes(from) ? "5000" : "6789" })) } });
          });
          await page.route("**/api/v1/statements?*", route => json(route, [{ ...(fixtures["/api/v1/statements"] as object[])[0], dueOn: day(10), remainingMinor: "10000" }]));
          await page.route("**/api/v1/expense-forecasts?*", route => json(route, [{ ...(fixtures["/api/v1/expense-forecasts"] as object[])[0], expectedOn: day(15), amountMinor: "5000" }]));
          await page.goto(`${base.origin}/reports`);
          await visibleText(page, "R$ 150,00");
          const categories = page.locator("#spending-by-category-BRL");
          await categories.getByText("+R$ 17,89 (+35,8%)", { exact: true }).waitFor();
          assert.deepEqual([...requestedPeriods].sort(), [previousMonth, currentMonth].sort());
          await categories.getByRole("button", { name: /Categoria sintética/ }).click();
          const details = page.getByRole("dialog", { name: "Categoria sintética" });
          await details.waitFor();
          const link = new URL((await details.getByRole("link", { name: "Abrir em Transações" }).getAttribute("href"))!, base.origin);
          assert.equal(link.pathname, "/entries");
          assert.deepEqual(Object.fromEntries(link.searchParams), { category: ids[7], from: currentMonth, to: currentMonthEnd });
          await page.keyboard.press("Escape");
          await details.waitFor({ state: "hidden" });
          assert.equal(await page.getByRole("heading", { name: "Detalhamento mensal" }).count(), viewport.width >= 1280 ? 1 : 0);
          await page.getByRole("combobox", { name: "Período do relatório" }).selectOption("year");
          await page.getByText(`Variações em relação a ${year - 1}. O período atual ainda está em andamento.`, { exact: true }).waitFor();
          await categories.getByText("+R$ 17,89 (+35,8%)", { exact: true }).waitFor();
          await visibleText(page, "R$ 150,00");
          assert(requestedPeriods.has(previousYear));
          assert.equal(await page.getByRole("link", { name: "Ver despesas previstas" }).getAttribute("href"), "/entries#previsoes");
          await noOverflow(page);
        });
        await scenario("P2-out-of-order", async (page, state) => {
          await page.goto(`${base.origin}/reports`);
          await visibleText(page, "R$ 123,45");
          let held: Route | undefined;
          let markHeld!: () => void;
          const requested = new Promise<void>(resolve => { markHeld = resolve; });
          state.reportHook = async (route, url) => {
            if (Date.parse(url.searchParams.get("to")!) - Date.parse(url.searchParams.get("from")!) > 60 * 86400000) return json(route, summary(url, "22222"));
            held = route;
            markHeld();
          };
          const period = page.getByRole("banner").getByRole("combobox", { name: "Período do relatório" });
          await period.selectOption("last-month");
          await Promise.race([requested, new Promise((_, reject) => setTimeout(() => reject(new Error("P2: consulta não observada")), 7000))]);
          await period.selectOption("year");
          await visibleText(page, "R$ 222,22");
          assert(held);
          await json(held, summary(new URL(held.request().url()), "11111")).catch(error => {
            assert(/closed|handled|canceled|cancelled|aborted/i.test(String(error)), "P2: erro inesperado ao liberar resposta antiga");
          });
          await page.waitForTimeout(300);
          assert.equal(await period.inputValue(), "year");
          await visibleText(page, "R$ 222,22");
          assert.equal(await page.getByText("R$ 111,11", { exact: true }).count(), 0, "P2: resposta obsoleta exibida");
        });
        await scenario("P2-card-settings", async page => {
          const secondCard = { ...accounts[2], id: "30000000-0000-4000-8000-000000000000", name: "Segundo cartão sintético" };
          let held: Route | undefined;
          let markRequested!: () => void;
          const requested = new Promise<void>(resolve => { markRequested = resolve; });
          await page.route("**/api/v1/accounts", route => json(route, [...accounts, secondCard]));
          await page.route("**/api/v1/cards/settings?*", route => {
            if (new URL(route.request().url()).searchParams.get("accountId") === ids[2]) {
              held = route; markRequested(); return;
            }
            return json(route, { accountId: secondCard.id, creditLimitMinor: "20000", closingDay: 12, dueDay: 22, billingTimezone: "America/Sao_Paulo", billingMode: "manual" });
          });
          await page.goto(`${base.origin}/settings`);
          await page.getByRole("button", { name: "Configurar cartão", exact: true }).click();
          const dialog = page.getByRole("dialog", { name: "Configurar cartão", exact: true });
          await Promise.race([requested, new Promise((_, reject) => setTimeout(() => reject(new Error("Configuração inicial não solicitada")), 7000))]);
          assert(await dialog.getByRole("button", { name: "Configurar cartão", exact: true }).isDisabled());
          await dialog.getByLabel("Cartão", { exact: true }).selectOption(secondCard.id);
          await page.waitForFunction(() => (document.querySelector('input[name="creditLimitMinor"]') as HTMLInputElement | null)?.value === "200,00");
          assert(await dialog.getByRole("button", { name: "Configurar cartão", exact: true }).isEnabled());
          assert(held);
          await json(held, fixtures["/api/v1/cards/settings"]).catch(() => undefined);
          await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
          assert.equal(await dialog.getByLabel("Cartão", { exact: true }).inputValue(), secondCard.id);
          assert.equal(await dialog.getByLabel("Limite (moeda do cartão)", { exact: true }).inputValue(), "200,00");
          assert.equal(await dialog.getByLabel("Dia de vencimento", { exact: true }).inputValue(), "22");
        });
        await scenario("financial-cycle-suggestion", async page => {
          const secondCard = { ...accounts[2], id: ids[5], name: "Cartão com fechamento no dia 31" };
          const archivedCard = { ...accounts[2], id: ids[6], name: "Cartão arquivado", isArchived: true };
          let savedDay = 1;
          const writes: unknown[] = [];
          await page.route("**/api/v1/accounts", route => json(route, [...accounts, secondCard, archivedCard]));
          await page.route("**/api/v1/cards/settings?*", route => {
            const accountId = new URL(route.request().url()).searchParams.get("accountId");
            return json(route, { ...fixtures["/api/v1/cards/settings"], accountId, closingDay: accountId === secondCard.id ? 31 : 20 });
          });
          await page.route("**/api/auth/session", route => json(route, { authenticated: true, csrfToken: "synthetic-csrf", dashboardPreferences: { cycleStartDay: savedDay, periodMode: "calendar" } }));
          await page.route("**/api/auth/preferences", route => {
            assert.equal(route.request().method(), "PATCH");
            const body = route.request().postDataJSON();
            writes.push(body);
            savedDay = body.cycleStartDay;
            return json(route, { cycleStartDay: savedDay, periodMode: "calendar" });
          });
          await page.goto(`${base.origin}/settings`);
          const cards = page.getByLabel("Usar fechamento de um cartão", { exact: true });
          const day = page.getByLabel("Dia de início", { exact: true });
          await cards.selectOption(secondCard.id);
          await visibleText(page, "Fechamento no dia 31. Confira a sugestão antes de salvar.");
          assert.equal(await day.inputValue(), "1");
          assert.equal(await cards.locator(`option[value="${archivedCard.id}"]`).count(), 0);
          await cards.selectOption(ids[2]!);
          await visibleText(page, "Fechamento no dia 20. Confira a sugestão antes de salvar.");
          assert.equal(await day.inputValue(), "21");
          const dates = await page.locator("[data-slot=card]").filter({ has: page.getByRole("heading", { name: "Ciclo financeiro" }) })
            .locator("time").evaluateAll(times => times.map(time => time.dateTime.slice(-2)));
          assert.deepEqual(dates, ["21", "20"]);
          assert.deepEqual(writes, []);
          await day.fill("22");
          assert.equal(await cards.inputValue(), "");
          await page.getByRole("button", { name: "Salvar ciclo", exact: true }).click();
          await visibleText(page, "Dia de início do ciclo salvo.");
          assert.deepEqual(writes, [{ cycleStartDay: 22 }]);
          await page.reload();
          await page.waitForFunction(() => (document.querySelector("#cycle-start-day") as HTMLInputElement | null)?.value === "22");
        });
        await scenario("P3-preview-retry", async (page, state) => {
          await page.goto(`${base.origin}/entries`);
          await visibleText(page, "Receita sintética");
          await newTransaction(page).click();
          const dialog = page.getByRole("dialog", { name: "Nova transação", exact: true });
          await dialog.getByRole("button", { name: "Receita", exact: true }).click();
          await dialog.getByLabel("Valor", { exact: true }).fill("123,45");
          await dialog.getByLabel("Descrição", { exact: true }).fill("Receita mockada");
          await dialog.getByLabel("Conta", { exact: true }).selectOption(ids[0]!);
          await dialog.getByRole("button", { name: "Revisar transação", exact: true }).click();
          await dialog.getByRole("button", { name: "Confirmar e salvar", exact: true }).waitFor();
          assert.equal(state.previews.length, 1);
          assert.equal(state.writes.length, 0);
          await dialog.getByRole("button", { name: "Editar dados", exact: true }).click();
          await dialog.getByLabel("Descrição", { exact: true }).fill("Receita mockada revisada");
          await dialog.getByRole("button", { name: "Revisar transação", exact: true }).waitFor();
          assert.equal(await dialog.getByText("Revise antes de gravar", { exact: true }).count(), 0);
          await dialog.getByRole("button", { name: "Revisar transação", exact: true }).click();
          await dialog.getByRole("button", { name: "Confirmar e salvar", exact: true }).click();
          await dialog.getByRole("alert").waitFor();
          assert.equal(await dialog.getByLabel("Descrição", { exact: true }).inputValue(), "Receita mockada revisada");
          assert.equal(state.previews.length, 2);
          assert.equal(state.writes.length, 1);
          await dialog.getByRole("button", { name: "Confirmar e salvar", exact: true }).click();
          await dialog.waitFor({ state: "hidden" });
          await visibleText(page, "Transação salva.");
          assert.equal(state.writes.length, 2);
          assert(state.writes[0]!.key);
          assert.equal(state.writes[0]!.key, state.writes[1]!.key);
          assert.deepEqual(state.writes[0]!.body, state.writes[1]!.body);
          assert.equal(state.writes[0]!.body.amountMinor, "12345");
          assert.equal(state.writes[0]!.csrf, "synthetic-csrf");
          assert.equal(state.previews[1]!.operation, "income");
        });
        await scenario("P5-values-capabilities", async page => {
          await page.goto(base.origin);
          await visibleText(page, "R$ 9.007.199.254.740.993,01");
          for (const value of ["R$ 234,56", "R$ 123,45", "R$ 67,89"]) assert((await page.locator("body").innerText()).includes(value), `P5: valor ausente ${value}`);
          const period = page.getByRole("banner").getByRole("combobox", { name: "Período do resumo" });
          await period.waitFor();
          const ranges = await period.locator("optgroup").evaluateAll(groups => groups.map(group => group.getAttribute("label")));
          assert.equal(ranges.length, 3);
          assert(ranges.every(range => /^\d{2}\/\d{2}\/\d{4} a \d{2}\/\d{2}\/\d{4}$/.test(range ?? "")));
          assert.match(await page.getByRole("heading", { name: "Visão geral", level: 1 }).getAttribute("class") ?? "", /\bsr-only\b/);
          const bills = page.locator('[data-slot="card"]').filter({ has: page.getByRole("heading", { name: "Faturas a pagar" }) });
          await bills.getByText("R$ 200,02", { exact: true }).waitFor();
          assert.equal(await bills.getByRole("listitem").count(), 2);
          await page.getByRole("region", { name: "Gastos por categoria em BRL" }).getByText("100%", { exact: true }).first().waitFor();
          assert.deepEqual(await page.getByRole("main").getByRole("heading", { level: 2 }).allTextContents(), [
            "Resumo do período", "Evolução mensal", "Gastos por categoria", "Faturas a pagar", "Saldos atuais", "Últimas movimentações",
          ]);
          const evolution = page.getByRole("region", { name: "Evolução mensal em BRL" });
          await evolution.locator(".recharts-bar").nth(1).waitFor();
          await evolution.locator(".recharts-line").waitFor();
          const previousMonth = page.getByRole("button", { name: "Mês anterior", exact: true });
          const nextMonth = page.getByRole("button", { name: "Próximo mês", exact: true });
          assert(await nextMonth.isDisabled());
          await previousMonth.click();
          assert.equal(await period.inputValue(), "last-month");
          await previousMonth.click();
          assert.match(await period.inputValue(), /^\d{4}-\d{2}$/);
          await nextMonth.click();
          await nextMonth.click();
          assert.equal(await period.inputValue(), "month");
          assert(await nextMonth.isDisabled());
          assert.equal(await page.getByText(/patrimônio líquido|sincronizar banco|análise por ia|meta de economia/i).count(), 0);
          await page.goto(`${base.origin}/entries`);
          await visibleText(page, "Transferência própria sintética");
          assert.match(await page.locator(`[data-transaction-id="${ids[5]}"]:visible`).innerText(), /Transferência/);
          assert.match(await page.locator(`[data-transaction-id="${ids[6]}"]:visible`).innerText(), /Pagamento de fatura/);
          assert.equal(await page.getByRole("searchbox").count(), 0, "P5: busca sem suporte no contrato atual");
        });
        await scenario("account-detail", async page => {
          await page.goto(`${base.origin}/accounts/${ids[0]}`);
          const balance = page.getByText("R$ 9.007.199.254.740.993,01", { exact: true });
          await balance.waitFor();
          assert.equal(await balance.evaluate(element => Boolean(element.closest('[data-slot="card"]'))), false);
          await page.getByRole("heading", { name: "Gastos por categoria" }).waitFor();
          await page.getByRole("heading", { name: "Gastos por meio de pagamento" }).waitFor();
          await visibleText(page, "Categoria sintética");
          await visibleText(page, "Pix");
          await noOverflow(page);

          const header = page.getByRole("banner");
          assert.equal(await header.getByRole("combobox", { name: "Outras operações", includeHidden: true }).count(), 0);
          if (viewport.width >= 768) await header.getByRole("button", { name: "Nova transação" }).waitFor();
          const period = header.getByRole("combobox", { name: "Período da conta" });
          assert.equal(await period.inputValue(), "month");
          const [response] = await Promise.all([
            page.waitForResponse(response => {
              const url = new URL(response.url());
              return url.pathname === "/api/v1/reports/spending" && url.searchParams.get("accountId") === ids[0];
            }),
            header.getByRole("button", { name: "Mês anterior" }).click(),
          ]);
          assert.equal(await period.inputValue(), "last-month");
          const dates = await period.locator("option:checked").evaluate(option => option.parentElement?.getAttribute("label"));
          const query = new URL(response.url()).searchParams;
          const displayDate = (date: string | null) => date?.split("-").reverse().join("/");
          assert.equal(`${displayDate(query.get("from"))} a ${displayDate(query.get("to"))}`, dates);
          const main = page.getByRole("main");
          const backLink = main.getByRole("link", { name: "Contas", exact: true });
          assert.equal(await backLink.getAttribute("href"), "/accounts");
          assert(await backLink.evaluate(element => element.getBoundingClientRect().height >= 44));
          assert.deepEqual(await main.locator("a, h1").allTextContents(), ["Contas", "Conta sintética BRL"]);
          await backLink.click();
          await page.waitForURL(`${base.origin}/accounts`);
        });
        await scenario("P2-empty-error-retry", async (page, state) => {
          state.empty = true;
          await page.goto(`${base.origin}/reports`);
          await visibleText(page, "Sem despesas por categoria neste período.");
          state.empty = false;
          state.failReport = true;
          await page.reload();
          const summaryError = page.getByRole("alert").filter({ hasText: /Não foi possível carregar.*relatório/ });
          await summaryError.waitFor();
          assert.equal(await page.getByText("R$ 0,00", { exact: true }).count(), 0);
          state.failReport = false;
          await summaryError.getByRole("button", { name: "Tentar novamente", exact: true }).click();
          await visibleText(page, "R$ 123,45");
        });
        await scenario("P4-auth", async (page, state) => {
          state.authenticated = false;
          await page.goto(`${base.origin}/accounts`);
          await page.waitForURL(`${base.origin}/login`);
          await page.getByLabel("Usuário", { exact: true }).fill("owner");
          await page.getByLabel("Senha", { exact: true }).fill("senha-sintetica");
          await page.getByRole("button", { name: "Entrar", exact: true }).click();
          await page.waitForURL(`${base.origin}/`);
          await visibleText(page, "R$ 9.007.199.254.740.993,01");
          if (viewport.width < 768) await page.getByRole("button", { name: "Mais opções", exact: true }).click();
          await page.getByRole("button", { name: "Sair", exact: true }).filter({ visible: true }).first().click();
          await page.waitForURL(`${base.origin}/login`);
          assert.equal(state.authenticated, false);
        });
    })));
  } finally {
    await browser.close();
    await writeFile(join(output, "results.json"), JSON.stringify(results, null, 2));
  }
  for (const result of results) console.log(`${result.passed ? "PASS" : "FAIL"} ${result.scenario}${result.error ? `: ${result.error}` : ""}`);
  console.log(`Evidências: ${output}`);
  if (!results.length || results.some(result => !result.passed)) process.exitCode = 1;
}

main().catch(error => { console.error(error instanceof Error ? error.message : "Falha na preparação"); process.exitCode = 1; });
