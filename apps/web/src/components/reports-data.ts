import type { CategoryReport, DailySpending, ReportTrend } from "@finance/contracts";
import { magnitude, type FinanceSeriesPoint } from "./finance-chart-data";
import { formatDate, formatReportMonth, monthTick, offsetReportMonth, percentChangeBasisPoints, reportPeriod, todayCivil, type ReportMonth, type ReportRange } from "./finance-format";
import type { ExpenseForecastOption, StatementOption, TransactionOption } from "./workspace-types";

export type Period = { from: string; to: string };
export type CategoryField = "expenseMinor" | "incomeMinor";
export type CategoryRow = { id: string | null; name: string };

const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name, "pt-BR");
export const descending = (a: bigint, b: bigint) => a === b ? 0 : a > b ? -1 : 1;
const sum = (values: bigint[]) => values.reduce((total, value) => total + value, 0n);

export function divideRounded(total: bigint, count: number) {
  const divisor = BigInt(count);
  const rounded = (magnitude(total) + divisor / 2n) / divisor;
  return total < 0n ? -rounded : rounded;
}

export function savingRate(income: bigint, net: bigint) {
  return income > 0n ? (net * 10000n) / income : null;
}

export function previousCategoryPeriod(range: ReportRange, from: string) {
  if (from === "0001-01-01") return null;
  if (range !== "year") return reportPeriod(offsetReportMonth(from, -1));
  const year = String(Number(from.slice(0, 4)) - 1).padStart(4, "0");
  return { from: `${year}-01-01`, to: `${year}-12-31` };
}

/** The selector option for a period, so a link can restore the same choice on another screen. */
export function reportRangeFor(period: Period, now = new Date()): ReportRange | Period {
  const options: ReportRange[] = ["month", "last-month", "year", period.from.slice(0, 7) as ReportMonth];
  return options.find(option => {
    const { from, to } = reportPeriod(option, now);
    return from === period.from && to === period.to;
  }) ?? period;
}

export function categoryTotal(categories: CategoryReport[], currency: string, field: CategoryField) {
  return sum(categories.filter(row => row.currency === currency).map(row => BigInt(row[field])));
}

/** Largest amounts first. Without a loaded previous period, `previous` and `delta` stay null. */
export function categoryRanking(current: CategoryReport[], previous: CategoryReport[] | null, currency: string, field: CategoryField) {
  const amounts = new Map<string | null, { name: string; current: bigint; previous: bigint }>();
  for (const [period, categories] of [["current", current], ["previous", previous ?? []]] as const) {
    for (const category of categories) {
      if (category.currency !== currency) continue;
      const row = amounts.get(category.categoryId) ?? { name: category.categoryName ?? "Sem categoria", current: 0n, previous: 0n };
      row[period] = BigInt(category[field]);
      amounts.set(category.categoryId, row);
    }
  }
  const total = sum([...amounts.values()].map(row => row.current));
  return [...amounts].filter(([, row]) => row.current !== 0n || row.previous !== 0n).map(([id, row]) => ({
    id, name: row.name, current: row.current,
    previous: previous && row.previous,
    delta: previous && row.current - row.previous,
    percent: previous && percentChangeBasisPoints(row.previous, row.current),
    share: total > 0n ? Number((row.current * 10000n) / total) / 100 : null,
  })).sort((a, b) => descending(a.current, b.current) || byName(a, b));
}

function periodResults(series: FinanceSeriesPoint[], currency: string, today: string) {
  return series.map(({ from, to, incomeMinorByCurrency, expenseMinorByCurrency }) => {
    const income = BigInt(incomeMinorByCurrency[currency] ?? "0"), expense = BigInt(expenseMinorByCurrency[currency] ?? "0");
    return { from, to, income, expense, net: income - expense, rate: savingRate(income, income - expense), closed: to < today };
  });
}

/** Drops months before the first movement and empty months that have not started yet. */
export function monthlyResults(series: FinanceSeriesPoint[], currency: string, today = todayCivil()) {
  const rows = periodResults(series, currency, today);
  const moved = (row: (typeof rows)[number]) => row.income !== 0n || row.expense !== 0n;
  const first = rows.findIndex(moved);
  const months = first < 0 ? [] : rows.slice(first).filter(row => row.from <= today || moved(row));
  const closed = months.filter(row => row.closed);
  const average = closed.length ? {
    months: closed.length,
    income: divideRounded(sum(closed.map(row => row.income)), closed.length),
    expense: divideRounded(sum(closed.map(row => row.expense)), closed.length),
    net: divideRounded(sum(closed.map(row => row.net)), closed.length),
  } : null;
  return { months, average };
}

export type ResultInterval = "month" | "cycle" | "day";

/** Chart rows for each interval. Cycles are named after the month they end in, and days keep the whole period. */
export function resultRows(series: FinanceSeriesPoint[], currency: string, interval: ResultInterval = "month", today = todayCivil()) {
  if (interval === "day") return periodResults(series, currency, today).map(({ from, income, expense }) => ({
    key: from, tick: formatDate(from).slice(0, 5), title: formatDate(from), values: { income, expense },
  }));
  return monthlyResults(series, currency, today).months.map(({ from, to, income, expense, net }) => ({
    key: from, tick: monthTick(interval === "cycle" ? to : from),
    title: `${interval === "cycle" ? `${formatDate(from)} a ${formatDate(to)}` : formatReportMonth(from)}${from <= today && to >= today ? " (em andamento)" : ""}`,
    values: { income, expense, net },
  }));
}

/** Dates covered by the chart rows, which can be shorter than the requested series. */
export function shownRange(series: FinanceSeriesPoint[], interval: ResultInterval, today = todayCivil()): Period | null {
  const currencies = new Set(series.flatMap(point => [...Object.keys(point.incomeMinorByCurrency), ...Object.keys(point.expenseMinorByCurrency)]));
  const keys = new Set([...currencies].flatMap(currency => resultRows(series, currency, interval, today).map(row => row.key)));
  const shown = series.filter(point => keys.has(point.from));
  const { from } = shown[0] ?? series[0] ?? {}, { to } = shown.at(-1) ?? series.at(-1) ?? {};
  return from && to ? { from, to } : null;
}

function periodDates({ from, to }: Period) {
  const dates: string[] = [];
  const end = Date.parse(`${to}T00:00:00Z`);
  for (let time = Date.parse(`${from}T00:00:00Z`); time <= end; time += 86_400_000) dates.push(new Date(time).toISOString().slice(0, 10));
  return dates;
}

/** Running totals aligned by position in each period. The current line stops today. */
export function spendingPace(current: DailySpending[], previous: DailySpending[] | null, period: Period, previousPeriod: Period | null, today = todayCivil()) {
  const cumulative = (days: DailySpending[], dates: string[]) => {
    const amounts = new Map(days.map(day => [day.date, BigInt(day.expenseMinor)]));
    let total = 0n;
    return dates.map(date => total += amounts.get(date) ?? 0n);
  };
  const dates = periodDates(period), previousDates = previous && previousPeriod ? periodDates(previousPeriod) : [];
  const totals = cumulative(current, dates), previousTotals = cumulative(previous ?? [], previousDates);
  const elapsed = dates.filter(date => date <= today).length;
  const points = Array.from({ length: Math.max(dates.length, previousDates.length) }, (_, index) => ({
    date: dates[index] ?? null, previousDate: previousDates[index] ?? null,
    current: index < elapsed ? totals[index]! : null,
    previous: previousTotals[index] ?? null,
  }));
  const last = elapsed - 1;
  if (last < 0) return { points, reference: null };
  const now = totals[last]!, before = previousDates.length ? previousTotals[Math.min(last, previousTotals.length - 1)]! : null;
  return { points, reference: {
    date: dates[last]!, previousDate: before === null ? null : previousDates[Math.min(last, previousDates.length - 1)]!,
    current: now, previous: before, delta: before === null ? null : now - before,
    percent: before === null ? null : percentChangeBasisPoints(before, now),
  } };
}

export type CategoryMonthRow = CategoryRow & { months: bigint[]; total: bigint };

/** One row per category with an amount for every month, ordered by the total in the window. */
export function categoryMonths(trends: Pick<ReportTrend, "categories">[], currency: string, field: CategoryField): CategoryMonthRow[] {
  const rows = new Map<string | null, CategoryMonthRow>();
  trends.forEach(({ categories }, index) => {
    for (const category of categories) {
      const amount = BigInt(category[field]);
      if (category.currency !== currency || amount === 0n) continue;
      const row = rows.get(category.categoryId) ?? { id: category.categoryId, name: category.categoryName ?? "Sem categoria", months: trends.map(() => 0n), total: 0n };
      row.months[index] = amount;
      row.total += amount;
      rows.set(category.categoryId, row);
    }
  });
  return [...rows.values()].sort((a, b) => descending(a.total, b.total) || byName(a, b));
}

/** Keeps the largest categories and adds the others together, so every month still sums to its total. */
export function foldCategories(rows: CategoryMonthRow[], limit: number) {
  if (rows.length <= limit + 1) return { rows, others: null };
  const rest = rows.slice(limit);
  return { rows: rows.slice(0, limit), others: { count: rest.length, months: rest[0]!.months.map((_, index) => sum(rest.map(row => row.months[index]!))), total: sum(rest.map(row => row.total)) } };
}

export type FlowNode = { name: string; amount: bigint; role: "income" | "total" | "expense" | "saving"; category?: CategoryRow & { field: CategoryField } };

/** Money in equals money out: a deficit enters as "Saldo usado" and net refunds enter as their own source. */
export function moneyFlow(categories: CategoryReport[], currency: string, limit = 8) {
  const side = (field: CategoryField) => categoryRanking(categories, null, currency, field);
  const fold = (rows: { id: string | null; name: string; amount: bigint }[], field: CategoryField, role: "income" | "expense"): FlowNode[] => {
    const kept = rows.length <= limit + 1 ? rows : rows.slice(0, limit), rest = rows.slice(kept.length);
    return [
      ...kept.map(({ id, name, amount }) => ({ name, amount, role, category: { id, name, field } })),
      ...(rest.length ? [{ name: `Outras ${rest.length} categorias`, amount: sum(rest.map(row => row.amount)), role }] : []),
    ];
  };
  const income = side("incomeMinor"), expense = side("expenseMinor");
  const sources = fold(income.filter(row => row.current > 0n).map(row => ({ ...row, amount: row.current })), "incomeMinor", "income");
  const refunds: FlowNode[] = expense.filter(row => row.current < 0n).map(({ id, name, current }) => ({ name: `Reembolsos de ${name}`, amount: -current, role: "income", category: { id, name, field: "expenseMinor" } }));
  const targets = fold(expense.filter(row => row.current > 0n).map(row => ({ ...row, amount: row.current })), "expenseMinor", "expense");
  const net = sum([...sources, ...refunds].map(node => node.amount)) - sum(targets.map(node => node.amount));
  const inputs: FlowNode[] = [...sources, ...refunds, ...(net < 0n ? [{ name: "Saldo usado", amount: -net, role: "saving" as const }] : [])];
  const outputs: FlowNode[] = [...targets, ...(net > 0n ? [{ name: "Sobra do período", amount: net, role: "saving" as const }] : [])];
  return { inputs, outputs, total: sum(inputs.map(node => node.amount)) };
}

/** Effective transactions of one category, with only the share allocated to it. */
export function categoryTransactions(transactions: TransactionOption[], categoryId: string | null, field: CategoryField) {
  return transactions.flatMap(row => {
    if (row.reversedByTransactionIds?.length || (field === "incomeMinor" ? row.kind !== "income" : row.kind !== "expense" && row.kind !== "refund")) return [];
    const matches = (row.allocations ?? []).filter(item => item.categoryId === categoryId);
    if (!matches.length) return [];
    const allocated = sum(matches.map(item => BigInt(item.amountMinor)));
    return [{ row, amount: field === "incomeMinor" ? allocated : -allocated, split: matches.length !== row.allocations!.length }];
  }).sort((a, b) => b.row.occurredOn.localeCompare(a.row.occurredOn));
}

export function upcomingCommitments(statements: StatementOption[], forecasts: ExpenseForecastOption[], now = new Date()) {
  const today = todayCivil(now);
  const months = [1, 2, 3].map(offset => ({
    month: offsetReportMonth(today, offset),
    statementsMinor: 0n,
    forecastsMinor: 0n,
  }));
  for (const statement of statements) {
    const month = months.find(row => statement.dueOn.startsWith(row.month));
    const remaining = BigInt(statement.remainingMinor ?? "0");
    if (month && statement.currency === "BRL" && remaining > 0n) month.statementsMinor += remaining;
  }
  for (const forecast of forecasts) {
    const month = months.find(row => forecast.expectedOn.startsWith(row.month));
    if (month && forecast.currency === "BRL" && forecast.status === "projected") month.forecastsMinor += BigInt(forecast.amountMinor);
  }
  return months;
}
