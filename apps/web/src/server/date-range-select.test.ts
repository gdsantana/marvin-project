import assert from "node:assert/strict";
import test from "node:test";
import React, { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { DashboardPeriodSelect } from "../components/dashboard-period-select";

test("custom transactions period shows a short label, full dates and disabled month arrows", () => {
  Object.assign(globalThis, { React });
  const html = renderToStaticMarkup(createElement(DashboardPeriodSelect, {
    range: { from: "2024-02-29", to: "2026-11-30" },
    allowCustom: true,
    setRange: () => {},
  }));
  assert.match(html, /29\/02–30\/11/);
  assert.match(html, /29\/02\/2024 a 30\/11\/2026/);
  assert.match(html, /Período personalizado…/);
  assert.equal((html.match(/<button\b[^>]*disabled=""/g) ?? []).length, 2);
});

test("the standard dashboard period offers only monthly and yearly navigation", () => {
  Object.assign(globalThis, { React });
  const html = renderToStaticMarkup(createElement(DashboardPeriodSelect, { range: "month", setRange: () => {} }));
  assert.match(html, /value="last-month"/);
  assert.match(html, /value="year"/);
  assert.doesNotMatch(html, /Período personalizado/);
});

test("financial selector describes the cycle dates without an inline label and allows forward navigation", () => {
  Object.assign(globalThis, { React });
  const html = renderToStaticMarkup(createElement(DashboardPeriodSelect, {
    range: "2026-12", cycleStartDay: 21, datesTooltip: true, setRange: () => {},
  }));
  assert.match(html, /class="sr-only"><time dateTime="2026-11-21">21\/11\/2026<\/time> a <time dateTime="2026-12-20">20\/12\/2026<\/time>/);
  assert.match(html, /aria-label="Próximo ciclo"[^>]*><svg/);
  assert.doesNotMatch(html, /aria-label="Próximo ciclo"[^>]*\sdisabled=""|value="year"/);
});
