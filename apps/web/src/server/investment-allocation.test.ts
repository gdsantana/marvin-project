import assert from "node:assert/strict";
import test from "node:test";
import React, { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { EmergencyReserve, ReserveDetails } from "../components/emergency-reserve";
import { InvestmentAllocationCard, InvestmentCashSummary, InvestmentOverview, WealthComposition } from "../components/investment-overview";

test("investment accounts with the same name identify the broker and disambiguate repeated labels", () => {
  Object.assign(globalThis, { React });
  const scope = { activity: null, cashMinor: "0", contributionCount: 0, contributionMinor: "0", cashReturnCount: 0, cashReturnMinor: "0", openingByCategory: {} };
  const allocation = { byCategory: {}, amountMinor: "0", gainMinor: null };
  const portfolio = { strategic: allocation, reserve: allocation, incomplete: false, liquidity: [] };
  const reserve = { targetMinor: null, settings: { goalMinor: null, version: null, essentialCategoryIds: [] }, expensesFrom: "2025-07-01", expensesBefore: "2026-01-01",
    progressBasisPoints: null, monthlyEssentialMinor: null, coverageHundredths: null };
  const accounts = ["aaaa0001", "bbbb0002", "cccc0003"].map((id, index) => ({
    id, name: "Carteira", type: "investment" as const, currency: "BRL" as const, balanceMinor: "0",
    institutionId: index === 0 ? "a" : "b",
  }));
  const html = renderToStaticMarkup(createElement(InvestmentOverview, {
    investment: { portfolio: { ...portfolio, liquidity: accounts.map(account => ({
      accountId: account.id, category: "fixed_income" as const, amountMinor: "100", terms: "D+1",
    })) }, reserve, knownFinancialWealthMinor: "0", financialWealthMinor: "0", bankCashMinor: "0", consolidated: scope,
      accounts: accounts.map(({ id, name }) => ({ ...scope, portfolio, referenceOn: "2026-01-01", accountId: id, name, openingDate: "2026-01-01" })) },
    references: { categories: [], accounts, institutions: [{ id: "a", name: "Alfa" }, { id: "b", name: "Beta" }] },
    to: "2026-01-31", loading: false, createDisabled: false, csrf: "", reloadToken: 0, accountId: "", from: "2026-01-01", refreshReport() {},
  }));
  assert.match(html, /aria-label="Configurar reserva"/);
  assert.doesNotMatch(html, /Detalhes da reserva|Composição da reserva|Configurar meta/);
  assert.match(html, /Carteira de longo prazo/);
  assert.match(html, /Sem média/);
  assert.match(html, /Alfa · Carteira<\/option>/);
  assert.match(html, /Beta · Carteira · bbbb0002<\/option>/);
  assert.match(html, /Beta · Carteira · cccc0003<\/option>/);
});

test("strategic investment legend includes exact values and percentages without interacting with the chart", () => {
  Object.assign(globalThis, { React });
  const html = renderToStaticMarkup(createElement(InvestmentAllocationCard, {
    allocation: { fixed_income: "350000", stocks: "150000" },
    referenceOn: "2026-10-31",
  }));
  const legend = html.match(/<ul[^>]+aria-label="Alocação por classe"[\s\S]*?<\/ul>/)?.[0];
  assert.ok(legend);
  assert.match(legend, /Renda fixa[\s\S]*R\$\s3\.500,00[\s\S]*70%/);
  assert.match(legend, /Ações[\s\S]*R\$\s1\.500,00[\s\S]*30%/);
  assert.match(html, /datetime="2026-10-31"/i);
});

test("strategic investment card shows an empty state when no holdings were registered", () => {
  Object.assign(globalThis, { React });
  const html = renderToStaticMarkup(createElement(InvestmentAllocationCard, { allocation: {} }));
  assert.match(html, /Nenhum valor aplicado foi informado para esta finalidade/);
  assert.doesNotMatch(html, /Alocação por classe/);
});

test("distribuição da carteira de longo prazo usa as classes informadas no painel e na corretora", () => {
  Object.assign(globalThis, { React });
  const allocation = { crypto: "317599" };
  for (const referenceOn of [undefined, "2026-10-31"]) {
    const html = renderToStaticMarkup(createElement(InvestmentAllocationCard, { allocation, incomplete: true, referenceOn }));
    assert.match(html, /apenas as classes informadas/);
    assert.match(html, /Alocação por classe[\s\S]*3\.175,99[\s\S]*100%/);
    const empty = renderToStaticMarkup(createElement(InvestmentAllocationCard, { allocation: { crypto: "0" }, incomplete: true, referenceOn }));
    assert.match(empty, /Nenhum valor aplicado/);
    assert.doesNotMatch(empty, /Alocação por classe/);
  }
  const reserve = renderToStaticMarkup(createElement(InvestmentAllocationCard, { allocation, incomplete: true, purpose: "reserve" }));
  assert.match(reserve, /100%/);
});

test("resumo distingue transferência, caixa e compra registrada", () => {
  Object.assign(globalThis, { React });
  const scope = { cashMinor: "10500", contributionCount: 1, contributionMinor: "500000", cashReturnCount: 0, cashReturnMinor: "0", openingByCategory: {} };
  const to = "2025-01-31";
  const empty = renderToStaticMarkup(createElement(InvestmentCashSummary, { scope: { ...scope, activity: null }, to }));
  assert.match(empty, /Sem operações de ativos/);
  assert.doesNotMatch(empty, /Aportes em ativos/);
  const activity = { purchasesMinor: "489500", exitsMinor: "0", incomeMinor: "0", realizedMinor: "0" };
  const html = renderToStaticMarkup(createElement(InvestmentCashSummary, { scope: { ...scope, activity }, to }));
  assert.match(html, /Saldos em .*31\/01\/2025.*Transferências do período/);
  assert.match(html, /Saldo nas corretoras.*105,00.*Transferido para corretoras.*5\.000,00.*Aportes em ativos.*4\.895,00/);
});

test("proporções usam apenas a carteira, a reserva e a conta corrente", () => {
  Object.assign(globalThis, { React });
  const scope = { activity: null, cashMinor: "1000", contributionCount: 0, contributionMinor: "0", cashReturnCount: 0, cashReturnMinor: "0", openingByCategory: {} };
  const allocation = { byCategory: {}, amountMinor: "0", gainMinor: null };
  const render = (checkingCashMinor?: string, amountMinor = "6000", reserve = "3000") => renderToStaticMarkup(createElement(WealthComposition, {
    to: "2026-10-31", investment: { accounts: [], consolidated: scope, bankCashMinor: "9000", checkingCashMinor,
      portfolio: { strategic: { ...allocation, amountMinor }, reserve: { ...allocation, amountMinor: reserve }, incomplete: true, liquidity: [] },
      reserve: { targetMinor: null, settings: { goalMinor: null, version: null, essentialCategoryIds: [] }, expensesFrom: "2026-04-01",
        expensesBefore: "2026-10-01", progressBasisPoints: null, monthlyEssentialMinor: null, coverageHundredths: null },
      knownFinancialWealthMinor: "19000", financialWealthMinor: null },
  }));
  const html = render("1000");
  assert.match(html, /Patrimônio total.*Total parcial.*190,00.*Carteira de longo prazo.*60%.*Reserva de emergência.*30%.*Conta corrente.*10%/);
  assert.match(html, /base dos percentuais.*100,00.*Demais saldos líquidos.*90,00/);
  assert.doesNotMatch(render("-1000"), /%/);
  assert.doesNotMatch(render("0", "0", "0"), /%|NaN/);
  assert.doesNotMatch(render(), /Conta corrente/);
});

function renderReserve(incomplete: boolean, coverageHundredths: string | null, gainMinor: string | null, component = EmergencyReserve) {
  Object.assign(globalThis, { React });
  const amountMinor = coverageHundredths === "200" ? "20000" : "0";
  return renderToStaticMarkup(createElement(component, {
    accounts: [],
    investment: {
      accounts: [], bankCashMinor: "0", knownFinancialWealthMinor: amountMinor, financialWealthMinor: incomplete ? null : amountMinor,
      consolidated: { activity: null, cashMinor: "0", contributionCount: 0, contributionMinor: "0", cashReturnCount: 0, cashReturnMinor: "0", openingByCategory: {} },
      portfolio: { incomplete, liquidity: [], strategic: { byCategory: {}, amountMinor: "0", gainMinor: null },
        reserve: { byCategory: { fixed_income: amountMinor }, amountMinor, gainMinor } },
      reserve: { targetMinor: null, settings: { goalMinor: null, version: null, essentialCategoryIds: [] },
        expensesFrom: "2026-04-01", expensesBefore: "2026-10-01", progressBasisPoints: null,
        monthlyEssentialMinor: coverageHundredths === null ? null : "10000", coverageHundredths },
    },
  }));
}

test("resgate total preserva ganhos e perdas acumulados sem inventar rendimento", () => {
  Object.assign(globalThis, { React });
  for (const gainMinor of ["1250", "-1250", "0", null]) {
    const allocation = renderToStaticMarkup(createElement(InvestmentAllocationCard, { allocation: {}, gainMinor }));
    for (const html of [allocation, renderReserve(false, "0", gainMinor, ReserveDetails)]) {
      if (gainMinor === "1250") assert.match(html, /Rendimento acumulado.*R\$\s12,50/);
      else if (gainMinor === "-1250") assert.match(html, /Rendimento acumulado.*−R\$\s12,50/);
      else assert.doesNotMatch(html, /Rendimento acumulado/);
    }
  }
});

test("cobertura parcial só aparece quando calculada sobre posição incompleta", () => {
  assert.match(renderReserve(true, "200", null), /Cobertura parcial.*2 meses.*Custo essencial mensal.*100,00/);
  assert.match(renderReserve(false, "200", null), /2 meses de cobertura/);
  assert.doesNotMatch(renderReserve(false, "200", null), /Cobertura parcial/);
  assert.match(renderReserve(true, null, null), /Sem média de despesas essenciais/);
  assert.doesNotMatch(renderReserve(true, null, null), /Cobertura parcial/);
});

test("donut de investimentos mostra só as classes da carteira selecionada", () => {
  Object.assign(globalThis, { React });
  const html = renderToStaticMarkup(createElement(InvestmentAllocationCard, {
    control: "Carteira de longo prazo", allocation: { fixed_income: "550000", stocks: "480000", real_estate_funds: "325000" },
  }));
  assert.match(html, /whitespace-nowrap[^>]*>R\$ 13\.550,00<\/p>/);
  assert.match(html, /13\.550,00[\s\S]*Renda fixa.*40,6%.*Ações.*35,4%.*Fundos imobiliários.*24%/);
});

test("reserva mostra o progresso real e limita a barra e o valor restante", () => {
  Object.assign(globalThis, { React });
  const empty = { amountMinor: "0", gainMinor: null, byCategory: {} };
  function render(targetMinor: string | null, progressBasisPoints: string | null, goalMonths?: number) {
    return renderToStaticMarkup(createElement(EmergencyReserve, {
      accounts: [], categories: [],
      investment: {
        accounts: [], bankCashMinor: "0", knownFinancialWealthMinor: "20000", financialWealthMinor: "20000",
        consolidated: { activity: null, cashMinor: "0", contributionCount: 0, contributionMinor: "0", cashReturnCount: 0, cashReturnMinor: "0", openingByCategory: {} },
        portfolio: { incomplete: false, liquidity: [], strategic: empty, reserve: { ...empty, amountMinor: "20000" } },
        reserve: { targetMinor, progressBasisPoints, settings: { goalMonths, goalMinor: null, version: null, essentialCategoryIds: [] },
          expensesFrom: "2026-04-01", expensesBefore: "2026-10-01", monthlyEssentialMinor: targetMinor ? "10000" : null,
          coverageHundredths: targetMinor ? "200" : null },
      },
    }));
  }
  assert.match(render("40000", "5000", 4), /2 de 4 meses.*50%.*400,00.*Faltam.*200,00/);
  assert.match(render("10000", "20000", 1), /200%.*value="10000".*Faltam.*R\$\s0,00/);
  assert.match(render(null, null), /Sem meta/);
  assert.match(render(null, null, 6), /Sem média.*6 meses/);
  assert.doesNotMatch(render(null, null, 6), /<progress|NaN|Infinity/);
});
