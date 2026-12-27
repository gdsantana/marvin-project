import assert from "node:assert/strict";
import test from "node:test";
import { formatDate, formatDay, formatMinor, formatPercent, majorInputFromMinor, parseMajorToMinor, percentChangeBasisPoints } from "../components/finance-format";

test("form money conversion accepts decimal comma or period without floating-point math", () => {
  assert.equal(parseMajorToMinor("1.234,50"), null);
  assert.equal(parseMajorToMinor("2500,5"), "250050");
  assert.equal(parseMajorToMinor("2500.50"), "250050");
  assert.equal(parseMajorToMinor("-0,50"), "-50");
  assert.equal(parseMajorToMinor("-0,00"), "0");
  assert.equal(parseMajorToMinor("12,345"), null);
});

test("minor-unit formatting and edit values preserve exact signs and cents", () => {
  assert.equal(formatMinor("-123456", "BRL"), "−BRL 1.234,56");
  assert.equal(majorInputFromMinor("-123456"), "-1234,56");
  assert.equal(majorInputFromMinor(null), "");
  assert.equal(formatMinor("9223372036854775808", "BRL"), "BRL 92.233.720.368.547.758,08");
});

test("civil date labels use Brazilian order without timezone conversion", () => {
  assert.equal(formatDate("2026-10-26"), "26/10/2026");
  assert.equal(formatDate("2024-02-29"), "29/02/2024");
  assert.equal(formatDate(""), "");
});


test("day labels name today and yesterday and otherwise the day of the week", () => {
  assert.equal(formatDay("2026-03-01", "2026-03-01"), "Hoje, 01/03/2026");
  assert.equal(formatDay("2026-02-28", "2026-03-01"), "Ontem, 28/02/2026");
  assert.equal(formatDay("2026-02-27", "2026-03-01"), "Sexta, 27/02/2026");
  assert.equal(formatDay("2026-03-02", "2026-03-01"), "Segunda, 02/03/2026");
  assert.equal(formatDay("", "2026-03-01"), "");
});

test("period variation handles zero, negative baselines and large amounts exactly", () => {
  assert.equal(percentChangeBasisPoints(0n, 10n), null);
  assert.equal(percentChangeBasisPoints(10000n, 12500n), 2500n);
  assert.equal(percentChangeBasisPoints(-10000n, -5000n), 5000n);
  assert.equal(percentChangeBasisPoints(100000000000000000000n, 90000000000000000000n), -1000n);
});


test("civil date and report periods use Sao Paulo across UTC and year boundaries", async () => {
  const { todayCivil, reportPeriod } = await import("../components/finance-format");
  const instant = new Date("2027-01-01T01:30:00Z");
  assert.equal(todayCivil(instant), "2026-12-31");
  assert.deepEqual(reportPeriod("month", instant), { from: "2026-12-01", to: "2026-12-31" });
  assert.deepEqual(reportPeriod("last-month", instant), { from: "2026-11-01", to: "2026-11-30" });
  assert.deepEqual(reportPeriod("year", instant), { from: "2026-01-01", to: "2026-12-31" });
});

test("monthly navigation uses absolute civil months across years and leap days", async () => {
  const { formatReportMonth, offsetReportMonth, reportPeriod } = await import("../components/finance-format");
  assert.equal(offsetReportMonth("2026-01-01", -1), "2025-12");
  assert.equal(offsetReportMonth("2025-12-01", 1), "2026-01");
  assert.deepEqual(reportPeriod("2028-02", new Date("2029-04-01T12:00:00Z")), { from: "2028-02-01", to: "2028-02-29" });
  assert.equal(formatReportMonth("2026-11-01"), "Nov. 2026");
});
test("financial month follows the closing month and changes at the next start in São Paulo", async () => {
  const { financialReportPeriod } = await import("../components/finance-format");
  const before = new Date("2026-12-21T02:59:59Z");
  const after = new Date("2026-12-21T03:00:00Z");
  assert.deepEqual(financialReportPeriod("month", 21, before), { from: "2026-11-21", to: "2026-12-20" });
  assert.deepEqual(financialReportPeriod("month", 21, after), { from: "2026-12-21", to: "2027-01-20" });
  assert.deepEqual(financialReportPeriod("last-month", 21, after), financialReportPeriod("2026-12", 21, after));
  assert.deepEqual(financialReportPeriod("2027-03", 31, after), { from: "2027-02-28", to: "2027-03-30" });
});

test("percentages round to one decimal place", () => {
  assert.deepEqual([3396n, 3578n, 1197n, -1044n, -1045n, 10n, 0n, -4n].map(formatPercent), ["34%", "35,8%", "12%", "−10,4%", "−10,5%", "0,1%", "0%", "0%"]);
});
