import assert from "node:assert/strict";
import test from "node:test";
import React, { createElement, type ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { DashboardPeriodSelect } from "../components/dashboard-period-select";

Object.assign(globalThis, { React });
const setRange = () => {};
const render = (props: ComponentProps<typeof DashboardPeriodSelect>) => renderToStaticMarkup(createElement(DashboardPeriodSelect, props));

test("each screen offers only the periods it supports", () => {
  const custom = render({ setRange, range: { from: "2024-02-29", to: "2026-11-30" }, allowCustom: true });
  assert.match(custom, /29\/02\/2024 a 30\/11\/2026/);
  assert.match(custom, /Período personalizado/);
  assert.equal(custom.match(/<button\b[^>]*disabled=""/g)?.length, 2, "um intervalo livre não tem mês anterior nem próximo");

  const standard = render({ setRange, range: "month" });
  assert.match(standard, /value="last-month"[\s\S]*value="year"/);
  assert.doesNotMatch(standard, /Período personalizado/);

  const cycle = render({ setRange, range: "2026-12", cycleStartDay: 21, datesTooltip: true });
  assert.match(cycle, /dateTime="2026-11-21"[\s\S]*dateTime="2026-12-20"/);
  assert.match(cycle, /value="2026-12"[^>]*>Dez\. 2026</, "o ciclo leva o nome do mês em que fecha");
  assert.match(cycle, /aria-label="Próximo ciclo"/);
  assert.doesNotMatch(cycle, /aria-label="Próximo ciclo"[^>]*\sdisabled=""|value="year"/);
});
