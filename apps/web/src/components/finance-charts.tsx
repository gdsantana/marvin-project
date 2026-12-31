"use client";

import { useMemo } from "react";
import { Pie, PieChart, Sector, type PieProps } from "recharts";
import { ChartContainer, ChartTooltip, ChartTooltipContent } from "@/components/ui/chart";
import { Empty, EmptyDescription } from "@/components/ui/empty";
import { formatCurrencyMinor } from "./finance-format";
import { AnimatedPercentage } from "./animated-percentage";
import { amountChartData, chartCoordinate, magnitude } from "./finance-chart-data";
import { chartOpacityTransition, chartPointerOnly, chartTextOpacity, useChartHighlight } from "./chart-highlight";
import { loadedFade } from "./workspace-skeleton";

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
  return <div className={`relative mx-auto w-full ${loadedFade} ${portfolio ? "max-w-60" : compact ? "max-w-48" : "my-4 max-w-64"} ${expanded ? "md:my-0 md:max-w-72" : ""}`}>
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
