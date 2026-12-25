export type FinanceSeriesPoint = {
  from: string;
  to: string;
  incomeMinorByCurrency: Record<string, string>;
  expenseMinorByCurrency: Record<string, string>;
};

export function magnitude(value: bigint) { return value < 0n ? -value : value; }

// Only chart geometry uses numbers; money and tooltip values remain exact integers.
export function chartCoordinate(value: bigint, maximum: bigint) {
  return maximum === 0n ? 0 : Number((value * 1_000_000n) / maximum) / 10_000;
}

/** Round axis values (1, 2, 2.5 or 5 times a power of ten) that contain every amount and zero. */
export function axisTicks(minimum: bigint, maximum: bigint, count = 4) {
  const low = minimum < 0n ? minimum : 0n, high = maximum > 0n ? maximum : 0n;
  if (low === high) return [0n];
  const target = (high - low + BigInt(count) - 1n) / BigInt(count);
  let power = 1n;
  while (power * 10n < target) power *= 10n;
  const step = [power, power * 2n, ...(power % 10n === 0n ? [(power * 5n) / 2n] : []), power * 5n, power * 10n].find(value => value >= target)!;
  const ticks: bigint[] = [];
  for (let tick = -((-low + step - 1n) / step) * step; ; tick += step) {
    ticks.push(tick);
    if (tick >= high) return ticks;
  }
}

export function monthlyChartData(series: FinanceSeriesPoint[], currency: string, financial = false, daily = false) {
  const dateFormat = new Intl.DateTimeFormat("pt-BR", daily
    ? { day: "2-digit", month: "2-digit", timeZone: "UTC" }
    : { month: "short", year: "2-digit", timeZone: "UTC" });
  const rows = series.map(point => ({
    label: dateFormat.format(new Date(`${financial ? point.to : point.from}T00:00:00Z`)),
    from: point.from,
    to: point.to,
    incomeMinor: point.incomeMinorByCurrency[currency] ?? "0",
    expenseMinor: point.expenseMinorByCurrency[currency] ?? "0",
  }));
  const maximum = rows.reduce((max, row) => [max, magnitude(BigInt(row.incomeMinor)), magnitude(BigInt(row.expenseMinor))].reduce((a, b) => a > b ? a : b), 0n);
  return {
    maximum,
    rows: rows.map(row => ({ ...row, income: chartCoordinate(BigInt(row.incomeMinor), maximum), expense: chartCoordinate(BigInt(row.expenseMinor), maximum) })),
  };
}

/** Round axis values in minor units, always including zero. */
export function monthlyTicks(rows: { incomeMinor: string; expenseMinor: string }[]) {
  const values = [0n, ...rows.flatMap(row => [BigInt(row.incomeMinor), BigInt(row.expenseMinor)])];
  const min = values.reduce((a, b) => a < b ? a : b);
  const max = values.reduce((a, b) => a > b ? a : b);
  const rough = (max - min) / 4n;
  let power = 100n;
  while (power * 10n <= rough) power *= 10n;
  const step = [10n, 20n, 25n, 50n, 100n].map(factor => power * factor / 10n).find(value => value >= rough)!;
  const ticks: bigint[] = [];
  for (let tick = -((-min + step - 1n) / step) * step; ; tick += step) {
    ticks.push(tick);
    if (tick >= max) return ticks;
  }
}

export function amountChartData(rows: { label: string; amountMinor: string; fill?: string }[]) {
  const maximum = rows.reduce((max, row) => magnitude(BigInt(row.amountMinor)) > max ? magnitude(BigInt(row.amountMinor)) : max, 0n);
  return rows.map(row => ({ ...row, value: chartCoordinate(BigInt(row.amountMinor), maximum) }));
}

export function recentMonths(to: string, count = 6) {
  const [year, month] = to.split("-").map(Number);
  return Array.from({ length: count }, (_, index) => {
    const date = new Date(Date.UTC(year!, month! - count + index, 1));
    const y = date.getUTCFullYear();
    const m = String(date.getUTCMonth() + 1).padStart(2, "0");
    const last = new Date(Date.UTC(y, date.getUTCMonth() + 1, 0)).getUTCDate();
    return { from: `${y}-${m}-01`, to: `${y}-${m}-${String(last).padStart(2, "0")}` };
  });
}
