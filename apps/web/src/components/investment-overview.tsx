import { ArrowRightIcon } from "lucide-react";
import Link from "next/link";
import { PieChart } from "recharts";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { amountChartData } from "./finance-chart-data";
import { ExpenseDonutChart, HighlightPie } from "./finance-charts";
import { formatCurrencyMinor } from "./finance-format";
import { investmentDemo } from "./investment-demo-data";

import { chartPointerOnly, chartTextOpacity, useChartHighlight } from "./chart-highlight";

export function InvestmentAllocationCard({ linked = false }: { linked?: boolean }) {
  const { classes, currency } = investmentDemo;
  const highlight = useChartHighlight();

  return <Card className="gap-2">
    <CardHeader className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
      <div className="grid gap-1">
        <CardTitle><h2>{linked ? "Carteira de investimentos" : "Distribuição da carteira"}</h2></CardTitle>
        <CardDescription>Carteira fictícia · Posições de abertura</CardDescription>
      </div>
      {linked && <Link href="/investments" className="inline-flex min-h-11 w-fit items-center gap-1 text-sm font-medium text-primary underline-offset-4 hover:underline">
        Ver investimentos<ArrowRightIcon aria-hidden="true" className="size-3.5" />
      </Link>}
    </CardHeader>
    <CardContent className="@container">
      <div className="grid items-center gap-2 @md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] @md:gap-5">
        <ExpenseDonutChart highlight={highlight} rows={classes} currency={currency} groupLabel="classe" totalLabel="Total investido" ariaLabel="Distribuição do valor investido por classe" formatAmount={formatCurrencyMinor} compact={linked} expanded={!linked} />
        <ul className="divide-y divide-border @md:border-l @md:border-border @md:pl-5" aria-label="Alocação por classe">
          {classes.map(({ label, fill, share }, index) => <li key={label} className="flex items-center justify-between gap-3 py-2.5 text-sm">
            <span className="flex min-w-0 items-center gap-2.5">
              <span aria-hidden="true" className="size-2.5 shrink-0 rounded-[3px]" style={{ background: fill }} />
              <span className={chartTextOpacity(highlight.isDimmed(index))}>{label}</span>
            </span>
            <span className={`shrink-0 font-mono tabular-nums ${chartTextOpacity(highlight.isDimmed(index))}`}>{share}</span>
          </li>)}
        </ul>
      </div>
    </CardContent>
  </Card>;
}

export function InvestmentOverview() {
  const { classes } = investmentDemo;

  return <div className="grid gap-4 pb-6">
    <InvestmentAllocationCard />
    <section className="grid gap-3 sm:gap-4" aria-labelledby="investment-positions">
      <h2 id="investment-positions" className="text-base font-semibold">Posições por classe</h2>
      <div className="grid gap-3 sm:grid-cols-2 sm:gap-4">
        {classes.map(group => <InvestmentClassCard key={group.label} group={group} />)}
      </div>
    </section>
  </div>;
}

function InvestmentClassCard({ group: { label, holdings } }: { group: (typeof investmentDemo.classes)[number] }) {
  const highlight = useChartHighlight();
  const { currency } = investmentDemo;

  return <Card size="sm" className="gap-2">
    <CardHeader><CardTitle><h3>{label}</h3></CardTitle></CardHeader>
    <CardContent className="@container">
      <div className="grid min-w-0 items-center gap-2 @md:grid-cols-[auto_minmax(0,1fr)] @md:gap-4">
        <div
          aria-hidden="true"
          className="mx-auto w-fit"
          {...chartPointerOnly}
          onPointerLeave={() => highlight.setActive(null)}
        >
          <PieChart width={120} height={120} accessibilityLayer={false}>
            <HighlightPie
              highlight={highlight}
              data={amountChartData(holdings)}
              dataKey="value"
              nameKey="label"
              outerRadius={54}
              stroke="var(--card)"
              strokeWidth={holdings.length > 1 ? 2 : 0}
            />
          </PieChart>
        </div>
        <ul className="min-w-0 divide-y divide-border" aria-label={`Participação dos ativos em ${label}`}>
          {holdings.map((holding, index) => {
            const symbol = "symbol" in holding ? holding.symbol : null;
            const subtitle = symbol ? (holding.assetType === "fii" ? "Fundo imobiliário" : holding.name) : holding.assetType === "government_bond" ? "Tesouro Direto" : null;
            const textOpacity = chartTextOpacity(highlight.isDimmed(index));

            return <li key={holding.name} className="flex min-w-0 items-start justify-between gap-3 py-2.5">
              <div className="flex min-w-0 items-start gap-2">
                <span aria-hidden="true" className="mt-1.5 size-2.5 shrink-0 rounded-[3px]" style={{ background: holding.fill }} />
                <div className={`min-w-0 ${textOpacity}`}>
                  <p className="break-words text-sm font-medium">{holding.label}</p>
                  {subtitle && <p className="mt-0.5 break-words text-xs text-muted-foreground">{subtitle}</p>}
                </div>
              </div>
              <div className={`shrink-0 text-right font-mono tabular-nums ${textOpacity}`}>
                <p className="text-sm">{formatCurrencyMinor(holding.amountMinor, currency)}</p>
                <p className="mt-0.5 text-xs text-muted-foreground">{holding.share}</p>
              </div>
            </li>;
          })}
        </ul>
      </div>
    </CardContent>
  </Card>;
}
