import assert from "node:assert/strict";
import test from "node:test";
import React, { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { InvestmentAllocationCard, InvestmentCashSummary, InvestmentOverview } from "../components/investment-overview";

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
    to: "2026-01-31", loading: false, createDisabled: false, csrf: "", reloadToken: 0, onCreate() {}, onTransfer() {}, refreshReport() {},
  }));
  assert.match(html, /Alfa · Carteira 01\/01\/2026/);
  assert.match(html, /Beta · Carteira · bbbb0002 01\/01\/2026/);
  assert.match(html, /Configurar meta/);
  assert.match(html, /Composição da reserva/);
  assert.match(html, /Carteira estratégica/);
  assert.match(html, /Sem média/);
  assert.match(html, /seis meses fechados anteriores a 01\/01\/2026/);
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

test("distribuição estratégica usa as classes informadas no painel e na corretora", () => {
  Object.assign(globalThis, { React });
  const allocation = { crypto: "317599" };
  for (const linked of [true, false]) {
    const html = renderToStaticMarkup(createElement(InvestmentAllocationCard, { allocation, incomplete: true, linked }));
    assert.match(html, /apenas as classes informadas/);
    assert.match(html, /Alocação por classe[\s\S]*3\.175,99[\s\S]*100%/);
    const empty = renderToStaticMarkup(createElement(InvestmentAllocationCard, { allocation: { crypto: "0" }, incomplete: true, linked }));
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
  assert.match(html, /Caixa pelos lançamentos.*105,00.*Transferido para corretoras.*5\.000,00.*Aportes em ativos.*4\.895,00/);
});
