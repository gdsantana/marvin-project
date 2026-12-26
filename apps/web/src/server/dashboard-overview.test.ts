import assert from "node:assert/strict";
import test from "node:test";
import React, { createElement, type ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { DashboardOverview } from "../components/dashboard-overview";

test("the overview only says there are no transactions once its own list was loaded", () => {
  Object.assign(globalThis, { React });
  const render = (state: Pick<ComponentProps<typeof DashboardOverview>, "transactionsLoading" | "transactionsUnavailable">) => renderToStaticMarkup(createElement(DashboardOverview, {
    references: { accounts: [], categories: [], transactions: [], statements: [], institutions: [] }, report: null, reportError: false, series: [], categories: [],
    analyticsLoading: false, analyticsUnavailable: false, period: { from: "2026-10-01", to: "2026-10-31" }, ...state,
  }));
  assert.match(render({}), /Nenhum lançamento registrado/);
  assert.doesNotMatch(render({ transactionsLoading: true }), /Nenhum lançamento registrado/);
  const unavailable = render({ transactionsUnavailable: true });
  assert.match(unavailable, /Não foi possível carregar os lançamentos/);
  assert.doesNotMatch(unavailable, /Nenhum lançamento registrado/);
});
