"use client";

import { useMemo, useSyncExternalStore } from "react";
import { Bar, BarChart, CartesianGrid, Line, LineChart, Pie, PieChart, ReferenceLine, Sector, XAxis, YAxis, type PieProps } from "recharts";
import { ChartContainer, ChartLegend, ChartTooltip, ChartTooltipContent, type ChartConfig } from "@/components/ui/chart";
import { Empty, EmptyDescription } from "@/components/ui/empty";
import { formatCurrencyMinor, formatDate } from "./finance-format";
import { AnimatedPercentage } from "./animated-percentage";
import { amountChartData, chartCoordinate, magnitude, monthlyChartData, monthlyTicks, type FinanceSeriesPoint } from "./finance-chart-data";
import { chartOpacityTransition, chartPointerOnly, chartTextOpacity, useChartHighlight } from "./chart-highlight";


const motionQuery = "(prefers-reduced-motion: reduce)";
function subscribeMotion(callback: () => void) {
  const media = window.matchMedia(motionQuery);
  media.addEventListener("change", callback);
  return () => media.removeEventListener("change", callback);
}
export function useChartAnimation() {
  return !useSyncExternalStore(subscribeMotion, () => window.matchMedia(motionQuery).matches, () => true);
}

const monthlyConfig = {
  income: { label: "Receitas", color: "var(--chart-income)" },
  expense: { label: "Despesas", color: "var(--chart-expense)" },
} satisfies ChartConfig;
const monthlyKeys = ["income", "expense"] as const;

export const compactMoney = new Intl.NumberFormat("pt-BR", { notation: "compact", maximumFractionDigits: 1 });

function monthlyTickLabel(amount: bigint, currency: string) {
  if (amount === 0n) return "0";
  if (magnitude(amount) < 100_000n) return formatCurrencyMinor(amount.toString(), currency);
  const symbol = currency === "BRL" ? "R$" : currency;
  return `${amount < 0n ? "−" : ""}${symbol} ${compactMoney.format(magnitude(amount) / 100n)}`;
}

/** Recharts clones the legend content with its own props, so it must be a component rather than a DOM element. */
function MonthlyLegend({ isDimmed }: Pick<ChartHighlight, "isDimmed">) {
  return <ul className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1 pt-3">
    {monthlyKeys.map((key, index) => <li key={key} data-finance-series={key} className="flex items-center gap-1.5">
      <span aria-hidden="true" className="size-2 shrink-0 rounded-[2px]" style={{ backgroundColor: `var(--color-${key})` }} />
      <span className={chartTextOpacity(isDimmed(index))}>{monthlyConfig[key].label}</span>
    </li>)}
  </ul>;
}

export function MonthlyFinanceChart({ series, currency, variant = "bar", showLegend = true, compactEmpty = false, financial = false, daily = false }: { series: FinanceSeriesPoint[]; currency: string; variant?: "bar" | "line"; showLegend?: boolean; compactEmpty?: boolean; financial?: boolean; daily?: boolean }) {
  const animate = useChartAnimation();
  const { isDimmed, setActive } = useChartHighlight();
  const { rows: data, maximum } = useMemo(() => monthlyChartData(series, currency, financial, daily), [series, currency, financial, daily]);
  const intervalLabel = (row: (typeof data)[number]) => daily ? formatDate(row.from) : `${formatDate(row.from)} a ${formatDate(row.to)}`;
  const ticks = useMemo(() => monthlyTicks(data), [data]);
  const tickLabels = new Map(ticks.map(tick => [chartCoordinate(tick, maximum), monthlyTickLabel(tick, currency)]));
  const coordinates = [...tickLabels.keys()];
  const isLine = variant === "line";
  const Chart = isLine ? LineChart : BarChart;
  if (!data.some(row => BigInt(row.incomeMinor) !== 0n || BigInt(row.expenseMinor) !== 0n)) return <div className={compactEmpty ? "h-40" : "h-64 lg:h-72"}><ChartEmpty /></div>;
  return <>
    <div className="relative"><ChartContainer config={monthlyConfig} className="h-64 min-h-64 w-full min-w-0 aspect-auto lg:h-72" aria-label={`Receitas e despesas por ${daily ? "dia" : financial ? "ciclo" : "mês"} em ${currency}`}
      {...chartPointerOnly}
      onPointerLeave={() => setActive(null)}
      onPointerMove={event => {
        if (event.pointerType === "touch" || !(event.target instanceof Element)) return;
        const target = event.target;
        const index = monthlyKeys.findIndex(key => target.closest(`.finance-series-${key}, [data-finance-series="${key}"]`));
        setActive(index === -1 ? null : index);
      }}
    >
      <Chart accessibilityLayer data={data} margin={{ top: 12, right: 8, left: 8, bottom: 0 }}>
        <CartesianGrid vertical={false} />
        <XAxis dataKey="label" tick={{ fill: "var(--muted-foreground)" }} tickLine={false} axisLine={false} tickMargin={10} minTickGap={isLine ? 6 : 12}
          padding={isLine ? { left: 6, right: 6 } : undefined} tickFormatter={isLine ? (label: string) => label.split(" de ")[0]!.replace(/\.$/, "") : undefined} />
        {isLine ? <YAxis width="auto" ticks={coordinates} interval={0} tick={{ fill: "var(--muted-foreground)", fontSize: 11 }} tickLine={false} axisLine={false} tickMargin={8}
          domain={[coordinates[0] ?? 0, coordinates.at(-1) ?? 0]}
          tickFormatter={(coordinate: number) => tickLabels.get(coordinate) ?? ""} /> : <YAxis hide domain={["auto", "auto"]} />}
        <ReferenceLine y={0} stroke="var(--border)" />
        <ChartTooltip content={<ChartTooltipContent labelFormatter={financial || daily ? (label, payload) => {
          const row = payload[0]?.payload as (typeof data)[number] | undefined;
          return row ? intervalLabel(row) : label;
        } : undefined} formatter={(_value, name, item) => {
          const row = item.payload as (typeof data)[number];
          const key = name === "income" ? "incomeMinor" : "expenseMinor";
          return <span className={chartTextOpacity(isDimmed(name === "income" ? 0 : 1))}>{name === "income" ? monthlyConfig.income.label : monthlyConfig.expense.label}: <span className="tabular-nums">{formatCurrencyMinor(row[key], currency)}</span></span>;
        }} />} />
        {showLegend && <ChartLegend content={<MonthlyLegend isDimmed={isDimmed} />} />}
        {monthlyKeys.map((key, index) => {
          const color = `var(--color-${key})`;
          const className = `finance-series-${key} ${chartOpacityTransition} ${isDimmed(index) ? "opacity-30" : "opacity-100"}`;
          const animation = { isAnimationActive: animate, animationBegin: 0, animationDuration: 280, animationEasing: "ease-in-out" as const };

          return isLine
            ? <Line key={key} dataKey={key} className={className} stroke={color} strokeWidth={2.5} strokeDasharray={key === "expense" ? "5 4" : undefined} dot={{ r: 2.5 }} activeDot={{ className }} {...animation} />
            : <Bar key={key} dataKey={key} className={className} fill={color} radius={3} maxBarSize={28} {...animation} />;
        })}
      </Chart>
    </ChartContainer></div>
    <div className="sr-only">
      <table><caption>Valores por {financial ? "ciclo" : "mês"} em {currency}</caption><thead><tr><th>{financial ? "Ciclo" : "Mês"}</th><th>{monthlyConfig.income.label}</th><th>{monthlyConfig.expense.label}</th></tr></thead><tbody>{data.map(row => <tr key={row.from}><th>{financial ? intervalLabel(row) : row.label}</th><td>{formatCurrencyMinor(row.incomeMinor, currency)}</td><td>{formatCurrencyMinor(row.expenseMinor, currency)}</td></tr>)}</tbody></table>
    </div>
  </>;
}

type ChartHighlight = ReturnType<typeof useChartHighlight>;

export function HighlightPie({ highlight, ...props }: PieProps & { highlight: ChartHighlight }) {
  return <Pie
    {...props}
    isAnimationActive={false}
    rootTabIndex={-1}
    shape={(sector, index) => <Sector
      {...sector}
      className={chartOpacityTransition}
      opacity={highlight.isDimmed(index) ? 0.3 : 1}
      onPointerEnter={event => { if (event.pointerType !== "touch") highlight.setActive(index); }}
      onPointerLeave={() => highlight.setActive(null)}
    />}
  />;
}

type DonutRow = { label: string; amountMinor: string; fill: string };

export function DistributionDonut({ rows, currency, totalLabel, centerMinor, ariaLabel, portfolio = false }: {
  rows: (DonutRow & { id: string })[]; portfolio?: boolean; currency: string; totalLabel: string; centerMinor?: string; ariaLabel?: string;
}) {
  const highlight = useChartHighlight();
  const total = rows.reduce((sum, row) => sum + magnitude(BigInt(row.amountMinor)), 0n);
  return <div className={portfolio ? "grid items-center gap-3 @min-[33rem]:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]" : "grid items-center gap-2 @min-[22rem]:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]"}>
    <ExpenseDonutChart highlight={highlight} currency={currency} rows={rows} totalLabel={totalLabel} centerMinor={centerMinor} ariaLabel={ariaLabel} compact portfolio={portfolio} />
    <ul aria-label={portfolio ? "Alocação por classe" : undefined} className="divide-y divide-border">
      {rows.map((segment, index) => {
        const amount = BigInt(segment.amountMinor);
        const textOpacity = chartTextOpacity(highlight.isDimmed(index));

        return <li key={segment.id} className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5 py-1.5 text-xs">
          <span className="flex min-w-0 items-baseline gap-1.5"><span aria-hidden="true" className="size-2 shrink-0 rounded-full" style={{ backgroundColor: segment.fill }} /><span className={`min-w-0 break-words ${textOpacity}`}>{segment.label}</span></span>
          <span className={`ml-auto flex min-w-0 flex-wrap justify-end gap-x-2 text-right tabular-nums ${textOpacity}`}>
            <span className={amount < 0n ? "text-success" : "text-muted-foreground"}>{formatCurrencyMinor(segment.amountMinor, currency)}</span>
            <AnimatedPercentage value={chartCoordinate(magnitude(amount), total)} />
          </span>
        </li>;
      })}
    </ul>
  </div>;
}

export function ExpenseDonutChart({ rows, portfolio = false, centerMinor, highlight, currency, groupLabel = "categoria", totalLabel = "Despesas", compact = false, expanded = false, ariaLabel }: { rows: DonutRow[]; portfolio?: boolean; centerMinor?: string; highlight: ChartHighlight; currency: string; groupLabel?: string; totalLabel?: string; compact?: boolean; expanded?: boolean; ariaLabel?: string }) {
  const data = useMemo(() => amountChartData(rows).map(row => ({ ...row, value: Math.abs(row.value) })), [rows]);
  if (!data.some(row => row.value !== 0)) return <div className="my-4 h-56"><ChartEmpty /></div>;
  const total = rows.reduce((sum, row) => sum + BigInt(row.amountMinor), 0n);
  // Tabular digits use about 0.6em per character. Leave a little space on either side of long amounts.
  const centerAmount = formatCurrencyMinor(centerMinor ?? total.toString(), currency);
  return <div className={`relative mx-auto w-full ${portfolio ? "max-w-60" : compact ? "max-w-48" : "my-4 max-w-64"} ${expanded ? "md:my-0 md:max-w-72" : ""}`}>
    <ChartContainer {...chartPointerOnly} onPointerLeave={() => highlight.setActive(null)} config={{ value: { label: totalLabel } }} className={`w-full aspect-auto ${compact && !portfolio ? "h-44 min-h-44" : "h-56 min-h-56"} ${expanded ? "md:h-70" : ""}`} aria-label={ariaLabel ?? `Distribuição das despesas por ${groupLabel} em ${currency}`}>
      <PieChart accessibilityLayer>
        <ChartTooltip content={<ChartTooltipContent hideLabel formatter={(_value, _name, item) => {
          const row = item.payload as (typeof data)[number];
          return <span>{row.label}: <span className="tabular-nums">{formatCurrencyMinor(row.amountMinor, currency)}</span></span>;
        }} />} />
        <HighlightPie highlight={highlight} data={data} dataKey="value" nameKey="label" innerRadius={portfolio ? "72%" : "68%"} outerRadius="90%" strokeWidth={2} stroke="var(--card)" />
      </PieChart>
    </ChartContainer>

    <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
      <div className={`text-center ${portfolio ? "@container w-3/5 max-w-32" : compact ? "w-3/5 max-w-28" : "max-w-32"} ${expanded ? "md:max-w-40" : ""}`}>
        <p className={portfolio ? "sr-only" : "text-xs text-muted-foreground"}>{totalLabel}</p>
        <p className={`text-sm font-medium tabular-nums ${portfolio ? "whitespace-nowrap" : "break-words"} ${expanded ? "md:text-lg" : ""}`}
          style={portfolio ? { fontSize: `min(var(--text-sm), ${155 / centerAmount.length}cqw)` } : undefined}>
          {centerAmount}
        </p>
        {groupLabel === "categoria" && !compact && <p className="mt-1 text-xs text-muted-foreground">{rows.length} categorias</p>}
      </div>
    </div>
  </div>;
}

export function ChartEmpty() {
  return <Empty className="h-full min-h-40"><EmptyDescription>Sem movimentações neste período.</EmptyDescription></Empty>;
}
