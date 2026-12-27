import assert from "node:assert/strict";
import test from "node:test";
import React, { createElement, type ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { EmergencyReserve, ReserveDetails } from "../components/emergency-reserve";
import { InvestmentAllocationCard, InvestmentCashSummary, InvestmentOverview, WealthComposition } from "../components/investment-overview";

Object.assign(globalThis, { React });
type Investment = NonNullable<ComponentProps<typeof InvestmentOverview>["investment"]>;
const scope = { activity: null, cashMinor: "0", contributionCount: 0, contributionMinor: "0", cashReturnCount: 0, cashReturnMinor: "0", openingByCategory: {} };
const allocation = { byCategory: {}, amountMinor: "0", gainMinor: null };
const portfolio = { strategic: allocation, reserve: allocation, incomplete: false, liquidity: [] };

function investment({ portfolio: portfolioChange, reserve, ...change }: Partial<Omit<Investment, "portfolio" | "reserve">> & { portfolio?: Partial<Investment["portfolio"]>; reserve?: Partial<Investment["reserve"]> } = {}): Investment {
  return {
    accounts: [], consolidated: scope, bankCashMinor: "0", knownFinancialWealthMinor: "0", financialWealthMinor: "0", portfolio: { ...portfolio, ...portfolioChange },
    reserve: { targetMinor: null, settings: { goalMinor: null, version: null, essentialCategoryIds: [] }, expensesFrom: "2026-04-01", expensesBefore: "2026-10-01",
      progressBasisPoints: null, monthlyEssentialMinor: null, coverageHundredths: null, ...reserve }, ...change,
  };
}
const card = (props: ComponentProps<typeof InvestmentAllocationCard>) => renderToStaticMarkup(createElement(InvestmentAllocationCard, props));

test("contas de investimento com o mesmo nome mostram a corretora e, se preciso, o identificador", () => {
  const accounts = [["aaaa0001", "a"], ["bbbb0002", "b"], ["cccc0003", "b"]].map(([id, institutionId]) => ({ id: id!, name: "Carteira", type: "investment" as const, currency: "BRL" as const, balanceMinor: "0", institutionId: institutionId! }));
  const html = renderToStaticMarkup(createElement(InvestmentOverview, {
    investment: investment({ accounts: accounts.map(({ id, name }) => ({ ...scope, portfolio, referenceOn: "2026-01-01", accountId: id, name, openingDate: "2026-01-01" })) }),
    references: { categories: [], accounts, institutions: [{ id: "a", name: "Alfa" }, { id: "b", name: "Beta" }] },
    to: "2026-01-31", loading: false, createDisabled: false, csrf: "", reloadToken: 0, accountId: "", from: "2026-01-01", refreshReport() {},
  }));
  for (const label of ["Alfa · Carteira", "Beta · Carteira · bbbb0002", "Beta · Carteira · cccc0003"]) assert.ok(html.includes(`${label}</option>`), label);
});

test("a alocação mostra valor e percentual exatos por classe e avisa quando é parcial ou vazia", () => {
  const html = card({ allocation: { fixed_income: "550000", stocks: "480000", real_estate_funds: "325000" } });
  assert.match(html, /13\.550,00[\s\S]*Renda fixa[\s\S]*5\.500,00[\s\S]*40,6%[\s\S]*Ações[\s\S]*4\.800,00[\s\S]*35,4%[\s\S]*Fundos imobiliários[\s\S]*3\.250,00[\s\S]*24%/);
  assert.doesNotMatch(html, /apenas as classes informadas/);
  assert.match(card({ allocation: { crypto: "317599" }, incomplete: true }), /apenas as classes informadas[\s\S]*3\.175,99[\s\S]*100%/);
  for (const empty of [{}, { crypto: "0" }]) {
    assert.match(card({ allocation: empty }), /Nenhum valor aplicado/);
    assert.doesNotMatch(card({ allocation: empty }), /%/);
  }
});

test("resgate total preserva ganhos e perdas acumulados sem inventar rendimento", () => {
  for (const [gainMinor, shown] of [["1250", /Rendimento acumulado.*[^−]R\$\s12,50/], ["-1250", /Rendimento acumulado.*−R\$\s12,50/], ["0", null], [null, null]] as const) {
    const details = renderToStaticMarkup(createElement(ReserveDetails, { accounts: [], investment: investment({ portfolio: { reserve: { ...allocation, gainMinor } } }) }));
    for (const html of [card({ allocation: {}, gainMinor }), details]) {
      if (shown) assert.match(html, shown);
      else assert.doesNotMatch(html, /Rendimento acumulado/);
    }
  }
});

test("resumo distingue transferência, caixa e compra registrada", () => {
  const render = (activity: Investment["consolidated"]["activity"]) => renderToStaticMarkup(createElement(InvestmentCashSummary, { scope: { ...scope, cashMinor: "10500", contributionCount: 1, contributionMinor: "500000", activity }, to: "2025-01-31" }));
  assert.match(render(null), /Sem operações de ativos/);
  assert.doesNotMatch(render(null), /Aportes em ativos/);
  assert.match(render({ purchasesMinor: "489500", exitsMinor: "0", incomeMinor: "0", realizedMinor: "0" }),
    /31\/01\/2025.*Saldo nas corretoras.*105,00.*Transferido para corretoras.*5\.000,00.*Aportes em ativos.*4\.895,00/);
});

test("proporções do patrimônio usam apenas a carteira, a reserva e a conta corrente", () => {
  const render = (checkingCashMinor?: string, strategic = "6000", reserve = "3000") => renderToStaticMarkup(createElement(WealthComposition, { to: "2026-10-31", investment: investment({
    consolidated: { ...scope, cashMinor: "1000" }, bankCashMinor: "9000", checkingCashMinor, knownFinancialWealthMinor: "19000", financialWealthMinor: null,
    portfolio: { strategic: { ...allocation, amountMinor: strategic }, reserve: { ...allocation, amountMinor: reserve }, incomplete: true },
  }) }));
  const html = render("1000");
  assert.match(html, /Total parcial.*190,00.*Carteira de longo prazo.*60%.*Reserva de emergência.*30%.*Conta corrente.*10%/);
  assert.match(html, /base dos percentuais.*100,00.*Demais saldos líquidos.*90,00/);
  assert.doesNotMatch(render("-1000"), /%/);
  assert.doesNotMatch(render("0", "0", "0"), /%|NaN/);
  assert.doesNotMatch(render(), /Conta corrente/);
});

test("reserva mostra o progresso real, limita a barra e só chama de parcial a cobertura calculada sobre posição incompleta", () => {
  const render = (reserve: Partial<Investment["reserve"]>, incomplete = false) => renderToStaticMarkup(createElement(EmergencyReserve, {
    accounts: [], categories: [], investment: investment({ portfolio: { incomplete, reserve: { ...allocation, amountMinor: "20000" } }, reserve }),
  }));
  const months = (goalMonths: number) => ({ settings: { goalMonths, goalMinor: null, version: null, essentialCategoryIds: [] } });
  const covered = { monthlyEssentialMinor: "10000", coverageHundredths: "200" };
  assert.match(render({ ...covered, ...months(4), targetMinor: "40000", progressBasisPoints: "5000" }), /2 de 4 meses.*50%.*400,00.*Faltam.*200,00/);
  assert.match(render({ ...covered, ...months(1), targetMinor: "10000", progressBasisPoints: "20000" }), /200%.*value="10000".*Faltam.*R\$\s0,00/);
  assert.match(render({}), /Sem meta/);
  assert.match(render(months(6)), /Sem média.*6 meses/);
  assert.doesNotMatch(render(months(6)), /<progress|NaN|Infinity/);
  assert.match(render(covered, true), /Cobertura parcial.*2 meses.*100,00/);
  assert.match(render(covered), /2 meses de cobertura/);
  for (const html of [render(covered), render({}, true)]) assert.doesNotMatch(html, /Cobertura parcial/);
});
