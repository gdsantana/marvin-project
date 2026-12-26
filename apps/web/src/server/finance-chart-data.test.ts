import assert from "node:assert/strict";
import { test } from "node:test";
import { rankedSpending } from "../components/category-spending-list";
import { axisTicks, recentMonths } from "../components/finance-chart-data";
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

test("spending ranking drops income-only categories and leaves net refunds last", () => {
  const row = (categoryName: string, expenseMinor: string) => ({ categoryId: categoryName, categoryName, expenseMinor });
  assert.deepEqual(
    rankedSpending([row("Salário", "0"), row("Lazer", "1500"), row("Moradia", "90000"), row("Compras", "-99999"), row("Alimentação", "1500")]).map(item => item.categoryName),
    ["Moradia", "Alimentação", "Lazer", "Compras"],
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
