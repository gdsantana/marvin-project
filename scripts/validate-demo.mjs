import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { resolve } from "node:path";

const { chromium } = createRequire(resolve(process.env.PLAYWRIGHT_MODULE))("playwright");
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_EXECUTABLE });
const origin = "http://127.0.0.1:8058";
try {
  for (const width of [390, 1440]) {
    const page = await browser.newPage({ viewport: { width, height: 844 }, hasTouch: width === 390, reducedMotion: "reduce" });
    page.setDefaultTimeout(8000);
    await page.clock.install({ time: new Date("2026-12-14T15:00:00Z") });
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    page.on("response", response => { if (response.status() >= 400) errors.push(response.url()); });
    await page.route("**/*", route => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.origin !== origin || url.pathname.includes("/api/") || request.method() !== "GET") {
        errors.push(url.href);
        return route.abort();
      }
      return route.continue();
    });
    await page.goto(origin);
    await page.getByRole("link", { name: "Explorar demo" }).click();
    const button = name => page.getByRole("button", { name });
    const log = page.getByRole("log");
    const field = page.getByRole("textbox", { name: "Mensagem para Hermes" });
    const submit = button("Enviar mensagem");
    const ask = async (name, message, result) => {
      assert(await submit.isDisabled());
      await button(name).click();
      assert.match(await field.inputValue(), message);
      assert.equal(await button(name).getAttribute("aria-pressed"), "true");
      if (width === 390) await submit.click();
      else await field.press("Enter");
      assert.equal(await field.inputValue(), "");
      await log.getByText(result).last().waitFor();
    };
    const initial = page.getByText("R$ 4.754,80", { exact: true }).filter({ visible: true }).first();
    await initial.waitFor();
    const checkSegments = async locator => {
      assert(await locator.evaluate(el => el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight
        && getComputedStyle(el).scrollbarWidth === "none"), locator.toString());
    };
    await checkSegments(page.getByRole("group", { name: "Modo de visualização" }));
    assert(await page.evaluate(() => document.documentElement.scrollWidth === innerWidth));
    await button(/Hermes/).click();
    assert(await field.evaluate(node => node.readOnly));
    await button(/Mercado/).click();
    assert.equal(await log.getByRole("link").count(), 0);
    await button(/Mercado/).click();
    await ask("Alimentação", /Quanto gastei/, /842,50/);
    await ask(/Mercado/, /Gastei R/, /Registrei R/);
    await ask("Alimentação", /Quanto gastei/, /992,50/);
    await ask("Próxima fatura", /minha próxima fatura/, /275,90/);
    await ask(/Compra em/, /Registre uma compra/, /6 parcelas de R\$ 200/);
    await ask("Resumo do mês", /Faça um resumo/, /6\.104,80/);
    await log.getByRole("link", { name: /Ver transações/ }).click();
    await page.getByText("Supermercado", { exact: true }).filter({ visible: true }).first().waitFor();
    await page.getByText("Compra parcelada", { exact: true }).filter({ visible: true }).first().waitFor();
    assert(await page.evaluate(() => document.documentElement.scrollWidth === innerWidth));
    const checkHeight = async locator => {
      await locator.waitFor();
      assert.equal((await locator.boundingBox()).height, width === 390 ? 44 : 36, locator.toString());
    };
    const types = page.getByRole("group", { name: "Filtrar transações por tipo" });
    const filters = button(/^Filtros/);
    await checkHeight(page.getByPlaceholder("Descrição, categoria ou valor"));
    await checkHeight(types);
    await checkSegments(types);
    for (const option of await types.getByRole("button").all()) await checkHeight(option);
    await types.getByRole("button", { name: /^Despesas/ }).click();
    await types.getByRole("button", { name: /^Despesas/, pressed: true }).waitFor();
    await types.getByRole("button", { name: /^Todas/ }).click();
    await checkHeight(filters);
    await filters.click();
    await checkHeight(page.getByLabel("Filtrar por conta"));
    await page.keyboard.press("Escape");
    if (width > 1000) {
      const nav = page.getByRole("navigation", { name: "Navegação principal", exact: true });
      await nav.getByText("Contas").click();
      await page.getByRole("link", { name: "Conta Nubank" }).click();
      await page.getByText("Saldo atual", { exact: true }).filter({ visible: true }).first().waitFor();
      await nav.getByText("Início").click();
      await page.getByText("R$ 6.104,80", { exact: true }).filter({ visible: true }).first().waitFor();
      await button("Nova transação").click();
      const dialog = page.getByRole("dialog");
      await dialog.locator('[name="amountMinor"]').fill("10,00");
      await dialog.locator('[name="description"]').fill("Café expresso");
      await dialog.locator('[name="accountId"]').selectOption({ label: "Conta Nubank" });
      await dialog.locator('[type="submit"]').click();
      await button("Confirmar e salvar").click();
      await page.getByText("R$ 6.114,80", { exact: true }).filter({ visible: true }).first().waitFor();
      await button(/Restaurar dados/).click();
    } else {
      await page.clock.fastForward(30 * 60 * 1000);
    }
    await initial.waitFor();
    assert.equal(page.url(), origin + "/demo/");
    for (const [path, title] of [
      ["investments", "Total investido"], ["cards", "Seus cartões"],
      ["statements", "Faturas dos cartões"], ["reports", "Evolução mensal"], ["settings", "Cadastros e configurações"],
    ]) {
      await page.goto(origin + "/demo/" + path + "/");
      await page.getByText(title, { exact: true }).filter({ visible: true }).first().waitFor();
      assert(await page.evaluate(() => document.documentElement.scrollWidth === innerWidth), path);
      if (path === "investments") {
        const tabs = page.getByRole("tablist", { name: "Investimentos" });
        await checkHeight(tabs);
        await checkSegments(tabs);
        const month = page.getByRole("group", { name: "Navegação por período" }).getByRole("combobox");
        assert.equal(await month.evaluate(el => getComputedStyle(el).justifyContent), "center");
        const purpose = page.getByLabel("Finalidade da distribuição");
        for (const value of ["strategic", "reserve"]) {
          await purpose.selectOption(value);
          assert(await purpose.evaluate(el => el.scrollWidth <= el.clientWidth), value);
        }
      }
      assert.equal(await page.getByText("Tentar novamente").count(), 0, path);
    }
    assert.deepEqual(errors, []);
    await page.close();
    console.log(`Demo validada em ${width}px`);
  }
} finally { await browser.close(); }
