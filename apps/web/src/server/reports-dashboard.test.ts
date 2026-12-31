import assert from "node:assert/strict";
import test from "node:test";
import React, { createElement, type ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Summary, Wealth } from "../components/reports-dashboard";

Object.assign(globalThis, { React });

test("a failed comparison is not reported as a period without entries", () => {
  const render = (state: Pick<ComponentProps<typeof Summary>, "comparing" | "failed">) => renderToStaticMarkup(createElement(Summary, {
    title: "Resumo", report: null, period: { from: "2026-10-01", to: "2026-10-31" }, range: "month", currency: "BRL", previous: null, ...state,
  }));
  assert.match(render({ comparing: false, failed: true }), /Não foi possível carregar a comparação/);
  assert.doesNotMatch(render({ comparing: false, failed: true }), /Sem lançamentos no período anterior/);
  assert.match(render({ comparing: true, failed: false }), /Carregando a comparação/);
  assert.match(render({ comparing: false, failed: false }), /Sem lançamentos no período anterior/);
});

test("unavailable monthly data hides the wealth charts and keeps the totals of the period", () => {
  type Props = ComponentProps<typeof Wealth>;
  const series: Props["series"] = [{ from: "2026-01-01", to: "2026-01-31", balancesByCurrency: { BRL: "1000" }, incomeMinorByCurrency: {}, expenseMinorByCurrency: {} }];
  const investments = { accounts: [{}], consolidated: { contributionMinor: "150000", cashReturnMinor: "0", activity: null } } as unknown as Props["investments"];
  const render = (props: Partial<Props>) => renderToStaticMarkup(createElement(Wealth, { series, currency: "BRL", loading: false, unavailable: true, ...props }));
  const invested = render({ investments });
  assert.doesNotMatch(invested, /Sem movimentações|Evolução do patrimônio/);
  assert.match(invested, /1\.500,00/);
  assert.match(render({ investments, unavailable: false }), /Evolução do patrimônio/);
  // Balances come with the series, so a failed comparison does not hide them.
  assert.match(render({}), /Evolução do patrimônio/);
  assert.equal(render({ series: [] }), "");
});
