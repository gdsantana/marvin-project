import assert from "node:assert/strict";
import test from "node:test";
import React, { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { InvestmentAllocationCard, InvestmentOverview } from "../components/investment-overview";

test("investment accounts with the same name identify the broker and disambiguate repeated labels", () => {
  Object.assign(globalThis, { React });
  const scope = { cashMinor: "0", contributionCount: 0, contributionMinor: "0", cashReturnCount: 0, cashReturnMinor: "0", openingByCategory: {} };
  const accounts = ["aaaa0001", "bbbb0002", "cccc0003"].map((id, index) => ({
    id, name: "Carteira", type: "investment" as const, currency: "BRL" as const, balanceMinor: "0",
    institutionId: index === 0 ? "a" : "b",
  }));
  const html = renderToStaticMarkup(createElement(InvestmentOverview, {
    investment: { bankCashMinor: "0", consolidated: scope,
      accounts: accounts.map(({ id, name }) => ({ ...scope, accountId: id, name, openingDate: "2026-01-01" })) },
    references: { accounts, institutions: [{ id: "a", name: "Alfa" }, { id: "b", name: "Beta" }] },
    to: "2026-01-31", loading: false, createDisabled: false, csrf: "", reloadToken: 0, onCreate() {}, onTransfer() {},
  }));
  assert.match(html, /Alfa · Carteira<\/option>/);
  assert.match(html, /Beta · Carteira · bbbb0002<\/option>/);
  assert.match(html, /Beta · Carteira · cccc0003<\/option>/);
});

test("opening investment legend includes exact values and percentages without interacting with the chart", () => {
  Object.assign(globalThis, { React });
  const html = renderToStaticMarkup(createElement(InvestmentAllocationCard, {
    opening: { fixed_income: "350000", stocks: "150000" },
    openingDate: "2026-10-31",
  }));
  const legend = html.match(/<ul[^>]+aria-label="Alocação por classe"[\s\S]*?<\/ul>/)?.[0];
  assert.ok(legend);
  assert.match(legend, /Renda fixa[\s\S]*R\$\s3\.500,00[\s\S]*70%/);
  assert.match(legend, /Ações[\s\S]*R\$\s1\.500,00[\s\S]*30%/);
  assert.match(html, /datetime="2026-10-31"/i);
});

test("opening investment card shows an empty state when no holdings were registered", () => {
  Object.assign(globalThis, { React });
  const html = renderToStaticMarkup(createElement(InvestmentAllocationCard, { opening: {} }));
  assert.match(html, /Nenhum valor aplicado foi informado na abertura/);
  assert.doesNotMatch(html, /Alocação por classe/);
});
