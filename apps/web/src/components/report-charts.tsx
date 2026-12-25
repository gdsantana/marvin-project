"use client";

import { useMemo, useSyncExternalStore } from "react";
import { Bar, CartesianGrid, ComposedChart, Layer, Line, ReferenceLine, Sankey, XAxis, YAxis, type SankeyLinkProps, type SankeyNodeProps } from "recharts";
import { ChartContainer, ChartTooltip, type ChartConfig } from "@/components/ui/chart";
import { axisTicks, chartCoordinate, magnitude } from "./finance-chart-data";
import { ChartEmpty } from "./finance-charts";
import { chartPointerOnly } from "./chart-highlight";
import { formatCurrencyMinor, formatPercent } from "./finance-format";
import type { FlowNode, ResultInterval } from "./reports-data";

const compactMoney = new Intl.NumberFormat("pt-BR", { notation: "compact", maximumFractionDigits: 1 });

const motionQuery = "(prefers-reduced-motion: reduce)";
function subscribeMotion(callback: () => void) {
  const media = window.matchMedia(motionQuery);
  media.addEventListener("change", callback);
  return () => media.removeEventListener("change", callback);
}
function useChartAnimation() {
  return !useSyncExternalStore(subscribeMotion, () => window.matchMedia(motionQuery).matches, () => true);
}

export function useMediaQuery(query: string) {
  return useSyncExternalStore(callback => {
    const media = window.matchMedia(query);
    media.addEventListener("change", callback);
    return () => media.removeEventListener("change", callback);
  }, () => window.matchMedia(query).matches, () => false);
}

export type ChartSeries = {
  key: string;
  label: string;
  color: string;
  type: "bar" | "line";
  /** Draw below zero while labels and tooltips keep the original amount. */
  below?: boolean;
};
export type ChartRow = { key: string; tick: string; title: string; values: Record<string, bigint | null> };

function axisLabel(amount: bigint, currency: string, step: bigint) {
  if (amount === 0n) return "0";
  if (step % 100n !== 0n) return formatCurrencyMinor(amount.toString(), currency);
  return `${amount < 0n ? "−" : ""}${currency === "BRL" ? "R$" : currency}\u00a0${compactMoney.format(magnitude(amount) / 100n)}`;
}

/** Bars share one signed stack per row and lines overlay it on the same axis. */
export function SeriesChart({ series, rows, currency, ariaLabel, rowHeader, ticks, className = "h-64 lg:h-72" }: {
  series: ChartSeries[]; rows: ChartRow[]; currency: string; ariaLabel: string; rowHeader: string; ticks?: string[]; className?: string;
}) {
  const animate = useChartAnimation();
  const { data, scale, axis } = useMemo(() => {
    const plotted = (item: ChartSeries, row: ChartRow) => {
      const value = row.values[item.key];
      return value == null ? null : item.below ? -value : value;
    };
    let low = 0n, high = 0n;
    for (const row of rows) {
      let up = 0n, down = 0n;
      for (const item of series) {
        const value = plotted(item, row) ?? 0n;
        if (item.type === "bar") { if (value > 0n) up += value; else down += value; }
        else { if (value > high) high = value; if (value < low) low = value; }
      }
      if (up > high) high = up;
      if (down < low) low = down;
    }
    const axis = axisTicks(low, high);
    const scale = [axis[0]!, axis.at(-1)!].map(magnitude).reduce((a, b) => a > b ? a : b);
    return { axis, scale, data: rows.map(row => ({
      row, key: row.key,
      ...Object.fromEntries(series.map(item => {
        const value = plotted(item, row);
        return [item.key, value === null ? null : chartCoordinate(value, scale)];
      })),
    })) };
  }, [rows, series]);
  if (!rows.some(row => series.some(item => row.values[item.key]))) return <div className={className}><ChartEmpty /></div>;

  const labels = new Map(rows.map(row => [row.key, row.tick]));
  const coordinates = axis.map(amount => chartCoordinate(amount, scale));
  const step = axis.length > 1 ? axis[1]! - axis[0]! : 100n;
  const axisLabels = axis.map(amount => axisLabel(amount, currency, step));
  // Recharts measures "auto" too early without animation and clips the labels.
  const axisWidth = Math.ceil(Math.max(...axisLabels.map(label => label.length)) * 6.4) + 10;
  const config = Object.fromEntries(series.map(item => [item.key, { label: item.label, color: item.color }])) satisfies ChartConfig;
  const money = (value: bigint | null | undefined) => value == null ? "—" : formatCurrencyMinor(value.toString(), currency);
  const dots = rows.length <= 12;

  return <>
    <ChartContainer {...chartPointerOnly} config={config} className={`${className} aspect-auto w-full min-w-0`} aria-label={ariaLabel}>
      <ComposedChart accessibilityLayer data={data} stackOffset="sign" margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
        <CartesianGrid vertical={false} />
        <XAxis dataKey="key" ticks={ticks} tickFormatter={(key: string) => labels.get(key) ?? ""} tick={{ fill: "var(--muted-foreground)" }}
          tickLine={false} axisLine={false} tickMargin={8} minTickGap={6} interval={ticks ? "equidistantPreserveStart" : "preserveStartEnd"} />
        <YAxis width={axisWidth} type="number" ticks={coordinates} domain={[coordinates[0]!, coordinates.at(-1)!]} interval={0}
          tickFormatter={(value: number) => axisLabels[coordinates.indexOf(value)] ?? ""}
          tick={{ fill: "var(--muted-foreground)", fontSize: 11 }} tickLine={false} axisLine={false} tickMargin={6} />
        <ChartTooltip cursor={{ fill: "var(--muted)", fillOpacity: 0.5 }} content={({ active, payload }) => {
          const row = (payload?.[0]?.payload as { row: ChartRow } | undefined)?.row;
          if (!active || !row) return null;
          return <div className="grid max-w-72 gap-1.5 rounded-lg border border-border bg-background px-2.5 py-2 text-xs shadow-xl">
            <p className="font-medium">{row.title}</p>
            <dl className="grid gap-1">{series.filter(item => item.type === "line" ? row.values[item.key] != null : row.values[item.key]).map(item => <div key={item.key} className="flex items-baseline justify-between gap-4">
              <dt className="flex min-w-0 items-center gap-1.5 text-muted-foreground"><SeriesKey item={item} />{item.label}</dt>
              <dd className="tabular-nums">{money(row.values[item.key])}</dd>
            </div>)}</dl>
          </div>;
        }} />
        {series.map(item => item.type === "bar" && <Bar key={item.key} dataKey={item.key} stackId="amounts" fill={`var(--color-${item.key})`} stroke="var(--card)" strokeWidth={1.5}
          radius={[3, 3, 0, 0]} maxBarSize={28} isAnimationActive={animate} animationDuration={280} />)}
        <ReferenceLine y={0} stroke="var(--muted-foreground)" strokeOpacity={0.5} />
        {series.map(item => item.type === "line" && <Line key={item.key} dataKey={item.key} stroke={`var(--color-${item.key})`} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round"
          dot={dots && { r: 4, fill: `var(--color-${item.key})`, stroke: "var(--card)", strokeWidth: 2 }} activeDot={{ r: 5, stroke: "var(--card)", strokeWidth: 2 }}
          isAnimationActive={animate} animationDuration={280} />)}
      </ComposedChart>
    </ChartContainer>
    {series.length > 1 && <ul aria-hidden="true" className="mt-3 flex flex-wrap items-center justify-center gap-x-4 gap-y-1 text-xs">
      {series.filter(item => item.type === "line" || rows.some(row => row.values[item.key])).map(item => <li key={item.key} className="flex items-center gap-1.5"><SeriesKey item={item} />{item.label}</li>)}
    </ul>}
    <div className="sr-only"><table>
      <caption>{ariaLabel}</caption>
      <thead><tr><th scope="col">{rowHeader}</th>{series.map(item => <th scope="col" key={item.key}>{item.label}</th>)}</tr></thead>
      <tbody>{rows.map(row => <tr key={row.key}><th scope="row">{row.title}</th>{series.map(item => <td key={item.key}>{money(row.values[item.key])}</td>)}</tr>)}</tbody>
    </table></div>
  </>;
}

function SeriesKey({ item }: { item: ChartSeries }) {
  return <span aria-hidden="true" className={item.type === "line" ? "h-0.5 w-3 shrink-0 rounded-full" : "size-2 shrink-0 rounded-[2px]"} style={{ backgroundColor: item.color }} />;
}

const flowSeries: ChartSeries[] = [
  { key: "income", label: "Receitas", color: "var(--chart-income)", type: "bar" },
  { key: "expense", label: "Despesas", color: "var(--chart-expense)", type: "bar", below: true },
];
const resultSeries: ChartSeries[] = [...flowSeries, { key: "net", label: "Resultado", color: "var(--foreground)", type: "line" }];
const intervalNames: Record<ResultInterval, string> = { month: "Mês", cycle: "Ciclo", day: "Dia" };

/** Income above zero, expenses below and the result as a line. Days leave the result out, since it would only repeat the bars. */
export function ResultChart({ rows, currency, interval = "month" }: { rows: ChartRow[]; currency: string; interval?: ResultInterval }) {
  const name = intervalNames[interval];
  return <SeriesChart series={interval === "day" ? flowSeries : resultSeries} rows={rows} currency={currency} rowHeader={name}
    ariaLabel={`${interval === "day" ? "Receitas e despesas" : "Receitas, despesas e resultado"} por ${name.toLocaleLowerCase("pt-BR")} em ${currency}`} />;
}

const flowColors: Record<FlowNode["role"], string> = {
  income: "var(--chart-income)", total: "var(--muted-foreground)", expense: "var(--chart-expense)", saving: "var(--chart-1)",
};

export function MoneyFlowChart({ flow, currency, onSelect }: {
  flow: { inputs: FlowNode[]; outputs: FlowNode[]; total: bigint }; currency: string; onSelect: (category: NonNullable<FlowNode["category"]>) => void;
}) {
  const { inputs, outputs, total } = flow;
  const height = Math.max(340, Math.max(inputs.length, outputs.length) * 48);
  const data = useMemo(() => {
    const center = inputs.length;
    return {
      nodes: [...inputs, { name: "Total", amount: total, role: "total" as const }, ...outputs],
      links: [
        ...inputs.map((node, index) => ({ source: index, target: center, value: chartCoordinate(node.amount, total) })),
        ...outputs.map((node, index) => ({ source: center, target: center + 1 + index, value: chartCoordinate(node.amount, total) })),
      ],
    };
  }, [inputs, outputs, total]);
  if (total === 0n) return <div className="h-72"><ChartEmpty /></div>;

  // Recharts copies our node fields into the payload it lays out.
  const node = ({ x, y, width, height, payload }: SankeyNodeProps) => {
    const item = payload as unknown as FlowNode;
    const { category } = item;
    const share = formatPercent((item.amount * 10_000n) / total);
    const right = item.role !== "total" && x > 200;
    const middle = item.role === "total";
    const textX = right ? x - 8 : x + width + 8;
    return <Layer className={category && "cursor-pointer"} onClick={category && (() => onSelect(category))}>
      <rect x={x} y={y} width={width} height={Math.max(height, 2)} rx={2} fill={flowColors[item.role]} />
      <text x={middle ? x + width / 2 : textX} y={middle ? y - 8 : y + height / 2} textAnchor={middle ? "middle" : right ? "end" : "start"}
        dominantBaseline={middle ? "auto" : "middle"} fill="var(--foreground)" fontSize={12}>
        {item.name} <tspan className="tabular-nums" fill="var(--muted-foreground)" fontSize={11}>{formatCurrencyMinor(item.amount.toString(), currency)}{!middle && ` · ${share}`}</tspan>
      </text>
    </Layer>;
  };
  const link = ({ sourceX, targetX, sourceY, targetY, sourceControlX, targetControlX, linkWidth, payload }: SankeyLinkProps) => {
    const { source, target } = payload as unknown as { source: FlowNode; target: FlowNode };
    const color = flowColors[source.role === "total" ? target.role : source.role];
    return <path d={`M${sourceX},${sourceY}C${sourceControlX},${sourceY} ${targetControlX},${targetY} ${targetX},${targetY}`}
      fill="none" stroke={color} strokeWidth={Math.max(linkWidth, 1)} strokeOpacity={0.22} />;
  };
  return <div {...chartPointerOnly} onClickCapture={undefined}>
    <ChartContainer config={{}} className="aspect-auto w-full" style={{ height }} aria-label={`Fluxo do dinheiro em ${currency}`}>
      <Sankey data={data} node={node} link={link} nodeWidth={8} nodePadding={18} linkCurvature={0.5} iterations={64} sort={false} margin={{ top: 28, right: 4, bottom: 12, left: 4 }} />
    </ChartContainer>
    <ul className="sr-only">{[...inputs, ...outputs].map(item => <li key={`${item.role}-${item.name}`}>{item.name}: {formatCurrencyMinor(item.amount.toString(), currency)}</li>)}</ul>
  </div>;
}
