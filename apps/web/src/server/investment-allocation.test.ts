import assert from "node:assert/strict";
import test from "node:test";
import React, { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { InvestmentAllocationCard } from "../components/investment-overview";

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
