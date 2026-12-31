import assert from "node:assert/strict";
import { test } from "node:test";
import type { CategoryReport } from "@finance/contracts";
import {
  categoryMonths, categoryRanking, categoryTotal, categoryTransactions, divideRounded, foldCategories, moneyFlow, monthlyResults, resultRows, shownRange,
  previousCategoryPeriod, reportRangeFor, spendingPace, upcomingCommitments,
} from "../components/reports-data";
import type { ExpenseForecastOption, StatementOption, TransactionOption } from "../components/workspace-types";

test("category comparison uses the previous calendar month or year", () => {
  assert.deepEqual(previousCategoryPeriod("2027-01", "2027-01-01"), { from: "2026-12-01", to: "2026-12-31" });
  assert.deepEqual(previousCategoryPeriod("year", "2025-01-01"), { from: "2024-01-01", to: "2024-12-31" });
  assert.equal(previousCategoryPeriod("0001-01", "0001-01-01"), null);
});

const category = (id: string | null, name: string | null, expenseMinor: string, incomeMinor = "0"): CategoryReport => ({ categoryId: id, categoryName: name, currency: "BRL", expenseMinor, incomeMinor, netMinor: "0" });

test("category ranking orders exact amounts, keeps ended categories and omits the other side", () => {
  const current = [category(null, null, "-500"), category("market", "Mercado", "900719925474099301"), category("salary", "Salário", "0", "700")];
  const rows = categoryRanking(current, [category("market", "Mercado", "900719925474099001"), category("travel", "Viagem", "1000")], "BRL", "expenseMinor");
  assert.deepEqual(rows.map(({ name, current, previous, delta }) => [name, current, previous, delta]), [
    ["Mercado", 900719925474099301n, 900719925474099001n, 300n], ["Viagem", 0n, 1000n, -1000n], ["Sem categoria", -500n, 0n, -500n],
  ]);
  assert.deepEqual(categoryRanking(current, null, "BRL", "incomeMinor").map(row => [row.name, row.current, row.delta, row.share]), [["Salário", 700n, null, 100]]);
  assert.equal(categoryTotal(current, "BRL", "incomeMinor"), 700n);
});

test("monthly results average only closed months and drop unused ones", () => {
  const month = (from: string, to: string, income: string, expense: string) => ({ from, to, incomeMinorByCurrency: { BRL: income }, expenseMinorByCurrency: { BRL: expense } });
  const { months, average } = monthlyResults([
    month("2026-08-01", "2026-08-31", "0", "0"), month("2026-09-01", "2026-09-30", "1000", "400"), month("2026-10-01", "2026-10-31", "0", "0"),
    month("2026-11-01", "2026-11-30", "501", "1000"), month("2026-12-01", "2026-12-31", "9000", "1"), month("2027-01-01", "2027-01-31", "0", "0"),
  ], "BRL", "2026-12-25");
  assert.deepEqual(months.map(row => [row.from, row.net, row.rate, row.closed]), [
    ["2026-09-01", 600n, 6000n, true], ["2026-10-01", 0n, null, true], ["2026-11-01", -499n, -9960n, true], ["2026-12-01", 8999n, 9998n, false],
  ]);
  assert.deepEqual(average, { months: 3, income: 500n, expense: 467n, net: 34n });
  assert.deepEqual(monthlyResults([], "BRL"), { months: [], average: null });
  assert.equal(divideRounded(-5n, 2), -3n);
});

test("result rows name months, cycles and days and keep exact amounts", () => {
  const point = (from: string, to: string, income: string, expense: string) => ({ from, to, incomeMinorByCurrency: { BRL: income }, expenseMinorByCurrency: { BRL: expense } });
  const months = resultRows([point("2026-10-01", "2026-10-31", "0", "0"), point("2026-11-01", "2026-11-30", "9223372036854775808", "-1"), point("2026-12-01", "2026-12-31", "5", "7")], "BRL", "month", "2026-12-25");
  assert.deepEqual(shownRange([point("2026-10-01", "2026-10-31", "0", "0"), point("2026-11-01", "2026-11-30", "0", "1"), point("2027-01-01", "2027-01-31", "0", "0")], "month", "2026-12-25"), { from: "2026-11-01", to: "2026-11-30" });
  assert.equal(shownRange([], "month"), null);
  assert.deepEqual(months.map(row => [row.tick, row.title]), [["nov", "Nov. 2026"], ["dez", "Dez. 2026 (em andamento)"]]);
  assert.deepEqual(months.map(row => row.values), [{ income: 9223372036854775808n, expense: -1n, net: 9223372036854775809n }, { income: 5n, expense: 7n, net: -2n }]);
  const cycles = resultRows([point("2026-11-26", "2026-12-25", "5", "0"), point("2026-12-26", "2027-01-25", "0", "3")], "BRL", "cycle", "2026-12-25");
  assert.deepEqual(cycles.map(row => [row.tick, row.title]), [["dez", "26/11/2026 a 25/12/2026 (em andamento)"], ["jan", "26/12/2026 a 25/01/2027"]]);
  const days = resultRows([point("2026-12-01", "2026-12-01", "0", "0"), point("2026-12-02", "2026-12-02", "0", "4")], "BRL", "day", "2026-12-25");
  assert.deepEqual(days, [{ key: "2026-12-01", tick: "01/12", title: "01/12/2026", values: { income: 0n, expense: 0n } }, { key: "2026-12-02", tick: "02/12", title: "02/12/2026", values: { income: 0n, expense: 4n } }]);
});

test("spending pace compares the same day, stops today and handles shorter months", () => {
  const period = { from: "2027-03-01", to: "2027-03-31" }, previousPeriod = { from: "2027-02-01", to: "2027-02-28" };
  const days = [{ date: "2027-03-01", expenseMinor: "1000" }, { date: "2027-03-10", expenseMinor: "-200" }, { date: "2027-03-30", expenseMinor: "50" }];
  const previous = [{ date: "2027-02-05", expenseMinor: "400" }, { date: "2027-02-28", expenseMinor: "600" }];
  const running = spendingPace(days, previous, period, previousPeriod, "2027-03-10");
  assert.deepEqual(running.reference, { date: "2027-03-10", previousDate: "2027-02-10", current: 800n, previous: 400n, delta: 400n, percent: 10000n });
  assert.equal(running.points.length, 31);
  assert.equal(running.points[10]!.current, null);
  assert.equal(running.points[27]!.previous, 1000n);
  assert.equal(running.points[28]!.previous, null);
  const ended = spendingPace(days, previous, period, previousPeriod, "2027-04-15");
  assert.deepEqual([ended.reference?.current, ended.reference?.previous, ended.reference?.previousDate], [850n, 1000n, "2027-02-28"]);
  assert.equal(spendingPace(days, null, period, null, "2027-03-31").reference?.delta, null);
  assert.equal(spendingPace(days, previous, period, previousPeriod, "2027-02-28").reference, null);
});

test("folded categories keep every monthly total", () => {
  const months = [{ categories: [category("a", "A", "500"), category("b", "B", "30"), category("c", "C", "20")] }, { categories: [category("b", "B", "300"), category("c", "C", "-5"), category("d", "D", "7")] }];
  const rows = categoryMonths(months, "BRL", "expenseMinor");
  assert.deepEqual(rows.map(row => [row.name, row.months, row.total]), [["A", [500n, 0n], 500n], ["B", [30n, 300n], 330n], ["C", [20n, -5n], 15n], ["D", [0n, 7n], 7n]]);
  const folded = foldCategories(rows, 2);
  assert.deepEqual(folded.others, { count: 2, months: [20n, 2n], total: 22n });
  assert.equal(foldCategories(rows, 3).others, null);
});

test("money flow balances with a surplus, a deficit and net refunds", () => {
  const amounts = (flow: ReturnType<typeof moneyFlow>) => [flow.inputs, flow.outputs].map(side => side.map(node => [node.name, node.amount]));
  const surplus = moneyFlow([category("salary", "Salário", "0", "1000"), category("home", "Casa", "600"), category("shop", "Compras", "-50")], "BRL");
  assert.deepEqual(amounts(surplus), [[["Salário", 1000n], ["Reembolsos de Compras", 50n]], [["Casa", 600n], ["Sobra do período", 450n]]]);
  assert.equal(surplus.total, 1050n);
  const deficit = moneyFlow([category("salary", "Salário", "0", "100"), category("home", "Casa", "600")], "BRL");
  assert.deepEqual(amounts(deficit), [[["Salário", 100n], ["Saldo usado", 500n]], [["Casa", 600n]]]);
  const many = moneyFlow(Array.from({ length: 12 }, (_, index) => category(`c${index}`, `C${index}`, "10")), "BRL");
  assert.equal(many.outputs.length, 9);
  assert.deepEqual([many.outputs.at(-1)!.name, many.outputs.at(-1)!.amount, many.outputs.at(-1)!.category], ["Outras 4 categorias", 40n, undefined]);
  assert.equal(many.outputs.reduce((sum, node) => sum + node.amount, 0n), many.total);
});

test("category transactions add up to the report with splits, refunds and cancellations", () => {
  const allocation = (categoryId: string | null, amountMinor: string) => ({ categoryId, categoryName: categoryId, categoryType: "expense" as const, amountMinor });
  const rows: TransactionOption[] = [
    { id: "split", kind: "expense", description: "Mercado", occurredOn: "2026-12-01", allocations: [allocation("food", "-700"), allocation("home", "-300")] },
    { id: "refund", kind: "refund", description: "Estorno", occurredOn: "2026-12-03", allocations: [allocation("food", "200")] },
    { id: "cancelled", kind: "expense", description: "Duplicada", occurredOn: "2026-12-02", reversedByTransactionIds: ["reversal"], allocations: [allocation("food", "-900")] },
    { id: "reversal", kind: "adjustment", description: "Reversão", occurredOn: "2026-12-02", reversalOfTransactionId: "cancelled", allocations: [allocation("food", "900")] },
    { id: "loose", kind: "expense", description: "Sem categoria", occurredOn: "2026-12-02", allocations: [allocation(null, "-40")] },
    { id: "salary", kind: "income", description: "Salário", occurredOn: "2026-12-02", allocations: [allocation("pay", "5000")] },
  ];
  assert.deepEqual(categoryTransactions(rows, "food", "expenseMinor").map(({ row, amount, split }) => [row.id, amount, split]), [["refund", -200n, false], ["split", 700n, true]]);
  assert.deepEqual(categoryTransactions(rows, null, "expenseMinor").map(({ row, amount }) => [row.id, amount]), [["loose", 40n]]);
  assert.deepEqual(categoryTransactions(rows, "pay", "incomeMinor").map(({ amount }) => amount), [5000n]);
});

test("a period from a link selects the matching option", () => {
  const now = new Date("2026-12-25T15:00:00Z");
  assert.equal(reportRangeFor({ from: "2026-12-01", to: "2026-12-31" }, now), "month");
  assert.equal(reportRangeFor({ from: "2026-11-01", to: "2026-11-30" }, now), "last-month");
  assert.equal(reportRangeFor({ from: "2026-01-01", to: "2026-12-31" }, now), "year");
  assert.equal(reportRangeFor({ from: "2026-08-01", to: "2026-08-31" }, now), "2026-08");
  assert.deepEqual(reportRangeFor({ from: "2026-08-02", to: "2026-08-31" }, now), { from: "2026-08-02", to: "2026-08-31" });
});

test("future commitments add only positive invoice balances and projected expenses in the next three months", () => {
  const statement = (dueOn: string, remainingMinor: string): StatementOption => ({ id: dueOn, cardAccountId: "card", cardAccountName: "Cartão", currency: "BRL", status: "partially_paid", dueOn, remainingMinor });
  const forecast = (expectedOn: string, status: ExpenseForecastOption["status"]): ExpenseForecastOption => ({ id: expectedOn, accountId: "account", categoryId: null, description: "Previsão", expectedOn, currency: "BRL", amountMinor: "5000", status, realizedTransactionId: null, createdAt: "2026-11-10T00:00:00Z" });
  const months = upcomingCommitments(
    [statement("2026-11-30", "1000"), statement("2026-12-15", "12000"), statement("2027-01-02", "0"), statement("2027-01-20", "-100"), statement("2027-02-28", "1001"), statement("2027-03-01", "9999")],
    [forecast("2026-12-10", "projected"), forecast("2027-01-12", "realized"), forecast("2027-02-10", "cancelled"), forecast("2027-03-01", "projected")],
    new Date("2026-12-01T01:00:00Z"),
  );
  assert.deepEqual(months, [
    { month: "2026-12", statementsMinor: 12000n, forecastsMinor: 5000n },
    { month: "2027-01", statementsMinor: 0n, forecastsMinor: 0n },
    { month: "2027-02", statementsMinor: 1001n, forecastsMinor: 0n },
  ]);
});
