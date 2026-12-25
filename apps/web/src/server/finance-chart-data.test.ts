import assert from "node:assert/strict";
import { test } from "node:test";
import { rankedSpending } from "../components/category-spending-list";
import { axisTicks, monthlyChartData, monthlyTicks, recentMonths } from "../components/finance-chart-data";
import { dueStatements, type StatementOption } from "../components/workspace-types";

test("annual chart includes all twelve months instead of only July through December", () => {
  const months = recentMonths("2026-12-31", 12);
  assert.equal(months.length, 12);
  assert.deepEqual(months.map(month => month.from), Array.from({ length: 12 }, (_, index) => `2026-${String(index + 1).padStart(2, "0")}-01`));
  assert.equal(months[11]?.to, "2026-12-31");
});

test("six-month history crosses years and preserves leap February", () => {
  const months = recentMonths("2028-03-31");
  assert.equal(months.length, 6);
  assert.deepEqual(months[0], { from: "2027-10-01", to: "2027-10-31" });
  assert.deepEqual(months[4], { from: "2028-02-01", to: "2028-02-29" });
  assert.deepEqual(months[5], { from: "2028-03-01", to: "2028-03-31" });
});

test("monthly chart retains the exact amount behind its normalized scale", () => {
  const [month] = recentMonths("2026-11-30", 1);
  const amount = "9223372036854775808";
  const { maximum, rows } = monthlyChartData([{
    ...month!,
    incomeMinorByCurrency: { BRL: amount },
    expenseMinorByCurrency: { BRL: "-4611686018427387904" },
  }], "BRL");

  assert.equal(maximum, BigInt(amount));
  assert.equal(rows[0]?.income, 100);
  assert.equal(rows[0]?.expense, -50);
  assert.equal(rows[0]?.incomeMinor, amount);
});

test("axis ticks are round, evenly spaced and cover positive and negative months", () => {
  const ticks = monthlyTicks([{ incomeMinor: "610480", expenseMinor: "312345" }]);
  assert.equal(ticks[0], 0n);
  assert.ok(ticks.at(-1)! >= 610480n);
  assert.ok(ticks.length <= 6);
  assert.ok(ticks.every(tick => tick % 10_000n === 0n));

  const refunded = monthlyTicks([{ incomeMinor: "100000", expenseMinor: "-45000" }]);
  assert.ok(refunded[0]! <= -45000n && refunded.at(-1)! >= 100000n);
  assert.ok(refunded.includes(0n));
  assert.ok(monthlyTicks([]).includes(0n));
});

test("spending ranking drops income-only categories and sorts by amount", () => {
  const row = (categoryName: string, expenseMinor: string) => ({ categoryId: categoryName, categoryName, expenseMinor });
  assert.deepEqual(
    rankedSpending([row("Salário", "0"), row("Lazer", "1500"), row("Moradia", "90000"), row("Alimentação", "1500")]).map(item => item.categoryName),
    ["Moradia", "Alimentação", "Lazer"],
  );
});

test("due statements keep closed ones and only the next open one of each card", () => {
  const statement = (id: string, cardAccountId: string, dueOn: string, status: string) => ({ id, cardAccountId, dueOn, status }) as StatementOption;
  assert.deepEqual(dueStatements([
    statement("vencida", "a", "2026-11-05", "overdue"),
    statement("futura", "a", "2027-01-05", "open"),
    statement("atual", "a", "2026-12-05", "open"),
    statement("outro cartão", "b", "2027-02-05", "open"),
  ]).map(item => item.id), ["vencida", "atual", "outro cartão"]);
});

test("axis uses round values that contain the data and zero", () => {
  assert.deepEqual(axisTicks(0n, 804000n), [0n, 250000n, 500000n, 750000n, 1000000n]);
  assert.deepEqual(axisTicks(-475480n, 804000n), [-500000n, 0n, 500000n, 1000000n]);
  assert.deepEqual(axisTicks(-30n, -10n), [-30n, -20n, -10n, 0n]);
  assert.deepEqual(axisTicks(0n, 3n), [0n, 1n, 2n, 3n]);
  assert.deepEqual(axisTicks(0n, 0n), [0n]);
  const huge = 9223372036854775808n;
  assert.ok(axisTicks(0n, huge).at(-1)! >= huge);
});
