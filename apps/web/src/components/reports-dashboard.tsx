"use client";

import Link from "next/link";
import { ArrowRightIcon, ChevronRightIcon } from "lucide-react";
import { useMemo, useState, type ReactNode } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import type { CategoryReport, InvestmentSummary, MonthlySummary, ReportTrend } from "@finance/contracts";
import { useReportDetails, type ReportDetails } from "@/hooks/use-report-details";
import { SegmentedControl } from "./ui/segmented-control";
import { CategorySkeleton, loadedFade, MoneyFlowSkeleton, SeriesChartSkeleton, TableSkeleton } from "./workspace-skeleton";
import { formatDate, formatCurrencyMinor, formatPercent, formatReportMonth, monthTick, percentChangeBasisPoints, reportPeriod, todayCivil, type ReportRange } from "./finance-format";
import { MoneyFlowChart, ResultChart, SeriesChart, type ChartRow, type ChartSeries } from "./report-charts";
import { useMediaQuery } from "@/hooks/use-media-query";
import { CategoryTransactionsDialog, type CategorySelection } from "./report-transactions";
import {
  categoryMonths, categoryRanking, categoryTotal, divideRounded, foldCategories, moneyFlow, monthlyResults, resultRows, savingRate, spendingPace,
  type CategoryField, type CategoryRow, type Period,
} from "./reports-data";

export type ReportsDashboardProps = {
  range: ReportRange;
  spending?: ReactNode;
  commitments?: ReactNode;
  reloadToken: number;
  report: MonthlySummary | null;
  series: Pick<MonthlySummary, "from" | "to" | "balancesByCurrency" | "incomeMinorByCurrency" | "expenseMinorByCurrency">[];
  categories: CategoryReport[];
  analyticsLoading: boolean;
  analyticsUnavailable?: boolean;
};

type Series = ReportsDashboardProps["series"];
type Select = (category: CategoryRow & { field: CategoryField }, period?: Period) => void;

const twoColumns = "grid min-w-0 gap-3 sm:gap-4 xl:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]";
/** Where the section links land, clear of the fixed header. */
const target = "min-w-0 scroll-mt-20";
const categoryColors = [1, 2, 3, 4, 5].map(index => `var(--chart-${index})`);
const money = (amount: bigint | string, currency: string) => formatCurrencyMinor(String(amount), currency);
const signed = (amount: bigint, currency: string) => `${amount > 0n ? "+" : ""}${money(amount, currency)}`;
const periodLabel = ({ from }: Period, range: ReportRange) => range === "year" ? from.slice(0, 4) : formatReportMonth(from);

export function ReportsDashboard({ range, report, series, categories, analyticsLoading, analyticsUnavailable = false, spending, commitments, reloadToken }: ReportsDashboardProps) {
  const { from, to } = report ?? reportPeriod(range);
  const period = useMemo(() => ({ from, to }), [from, to]);
  const { details, failed, retry } = useReportDetails(range, period, reloadToken);
  const [selection, setSelection] = useState<(CategorySelection & { currency: string }) | null>(null);
  const wide = useMediaQuery("(min-width: 80rem)");
  const currencies = [...new Set([report?.balancesByCurrency, report?.incomeMinorByCurrency, report?.expenseMinorByCurrency].flatMap(item => Object.keys(item ?? {})))].sort();
  if (!currencies.length) currencies.push("BRL");
  const seriesLoading = analyticsLoading && !series.length;
  const detailsLoading = !details && !failed;

  return <div className="grid gap-3 sm:gap-4">
    {failed && <Alert variant="destructive"><AlertDescription>{details ? "Não foi possível atualizar as comparações e tendências." : "Não foi possível carregar as comparações e tendências."} <Button variant="outline" onClick={retry}>Tentar novamente</Button></AlertDescription></Alert>}
    {currencies.map((currency, index) => {
      const select: Select = (category, window = period) => setSelection({ ...category, ...window, currency });
      const showCategories = !analyticsUnavailable, showDetails = Boolean(details) || detailsLoading;
      const showWealth = seriesLoading || showDetails || series.length > 0 || Boolean(report?.investments?.accounts.length);
      const sections = [
        ...(showCategories ? [["monthly-results", "Evolução"]] : []), ...(showDetails ? [["spending-pace", "Ritmo"]] : []),
        ...(showCategories ? [["spending-by-category", "Categorias"]] : []), ...(showDetails ? [["category-trend", "Tendência"]] : []),
        ...(index === 0 && showWealth ? [["wealth", "Patrimônio"]] : []), ...(index === 0 && commitments ? [["commitments", "Compromissos"]] : []),
        ...(index === 0 && spending ? [["spending-method", "Pagamentos"]] : []),
      ];
      return <section key={currency} aria-labelledby={`report-${currency}`} className="grid min-w-0 gap-3 sm:gap-4">
        <Summary title={`Resumo do período${currencies.length > 1 ? ` · ${currency}` : ""}`} report={report} period={period} range={range} currency={currency} previous={details?.previous ?? null} comparing={detailsLoading} failed={failed && !details}
          usedFrom={range === "year" ? monthlyResults(series, currency).months[0]?.from : undefined} />
        <nav aria-label={`Seções do relatório${currencies.length > 1 ? ` em ${currency}` : ""}`} className="-mx-4 flex gap-2 overflow-x-auto overscroll-x-contain px-4 py-1 [scrollbar-width:none] md:hidden">
          {sections.map(([id, label]) => <a key={id} href={`#${id}-${currency}`} className={buttonVariants({ variant: "secondary", className: "shrink-0" })}>{label}</a>)}
        </nav>

        {(showCategories || details || detailsLoading) && <div className={twoColumns}>
          {showCategories && <MonthlyResults id={`monthly-results-${currency}`} loading={seriesLoading} currency={currency} series={series} />}
          {(details || detailsLoading) && <SpendingPace id={`spending-pace-${currency}`} details={details} period={period} range={range} currency={currency} />}
        </div>}

        {showCategories && <div className={wide ? twoColumns : "grid min-w-0"}>
          {wide && <MoneyFlow categories={categories} currency={currency} loading={analyticsLoading && !categories.length} onSelect={select} />}
          <CategoryBreakdown categories={categories} previous={details?.previous ?? null} comparing={detailsLoading} range={range} currency={currency} loading={analyticsLoading && !categories.length} onSelect={select} />
        </div>}

        {(details || detailsLoading) && <CategoryTrend id={`category-trend-${currency}`} trends={details?.trends} currency={currency} />}
        {wide && (details || detailsLoading) && <MonthlyDetail series={series} trends={seriesLoading ? undefined : details?.trends} currency={currency} onSelect={select} />}

        {index === 0 && <Wealth id={`wealth-${currency}`} series={series} trends={details?.trends} investments={report?.investments} currency={currency}
          loading={seriesLoading || detailsLoading} unavailable={analyticsUnavailable || (failed && !details)} />}

        {index === 0 && <div className={spending && commitments ? twoColumns : "grid min-w-0"}>{commitments && <div id={`commitments-${currency}`} className={`grid ${target}`}>{commitments}</div>}{spending && <div id={`spending-method-${currency}`} className={`grid ${target}`}>{spending}</div>}</div>}
      </section>;
    })}
    <CategoryTransactionsDialog selection={selection} currency={selection?.currency ?? "BRL"} reloadToken={reloadToken} onClose={() => setSelection(null)} />
  </div>;
}

export function Summary({ title, report, period, range, currency, previous, comparing, failed, usedFrom }: {
  title: string; report: MonthlySummary | null; period: Period; range: ReportRange; currency: string; previous: ReportDetails["previous"]; comparing: boolean; failed: boolean; usedFrom?: string;
}) {
  const income = BigInt(report?.incomeMinorByCurrency[currency] ?? "0"), expense = BigInt(report?.expenseMinorByCurrency[currency] ?? "0"), net = income - expense;
  const before = report && previous && {
    income: categoryTotal(previous.categories, currency, "incomeMinor"),
    expense: categoryTotal(previous.categories, currency, "expenseMinor"),
  };
  const rate = savingRate(income, net), previousRate = before && savingRate(before.income, before.income - before.expense);
  const balance = report?.balancesByCurrency[currency] ?? "0";
  const investments = report?.investments?.accounts.length ? report.investments : undefined;
  const today = todayCivil();
  const open = period.from <= today && period.to >= today;
  // Days before the first recorded month would dilute the average.
  const start = usedFrom && usedFrom > period.from ? usedFrom : period.from;
  const days = periodDays({ from: start, to: open ? today : period.to });
  const loading = !report;
  return <Card size="sm" className="gap-3 px-1">
    <CardHeader>
      <CardTitle><h2 id={`report-${currency}`}>{title}</h2></CardTitle>
      <CardDescription className="text-xs">{previous ? `Variações em relação a ${periodLabel(previous.period, range)}${open ? ". O período atual ainda está em andamento." : "."}` : comparing ? "Carregando a comparação…" : failed ? "Não foi possível carregar a comparação com o período anterior." : "Sem lançamentos no período anterior para comparar."}</CardDescription>
    </CardHeader>
    <CardContent>
      <dl className="grid grid-cols-2 gap-x-3 gap-y-4 md:grid-cols-3 2xl:grid-cols-6 2xl:gap-x-4">
        <Metric loading={loading} label="Receitas" value={money(income, currency)} className="text-success"
          detail={before && <Change before={before.income} after={income} currency={currency} good="up" />} />
        <Metric loading={loading} label="Despesas" value={money(expense, currency)} className="text-destructive"
          detail={before && <Change before={before.expense} after={expense} currency={currency} good="down" />} />
        <Metric loading={loading} label="Resultado" value={money(net, currency)} className={net < 0n ? "text-destructive" : undefined}
          detail={before && <Change before={before.income - before.expense} after={net} currency={currency} good="up" amountOnly />} />
        <Metric loading={loading} label="Taxa de poupança" value={rate === null ? "—" : formatPercent(rate)}
          detail={loading ? null : rate === null ? "Sem receitas no período" : previousRate == null ? "Resultado ÷ receitas" : `Antes: ${formatPercent(previousRate)}`} />
        <Metric loading={loading} label="Gasto médio por dia" value={money(divideRounded(expense, days), currency)} detail={`${days} ${days === 1 ? "dia" : "dias"}${start !== period.from ? ` desde ${formatDate(start).slice(0, 5)}` : open ? " até hoje" : ""}`} />
        <Metric loading={loading} label={`Patrimônio em ${formatDate(period.to)}`} value={money(investments?.knownFinancialWealthMinor ?? balance, currency)}
          detail={investments ? `${investments.portfolio.incomplete ? "Parcial · " : ""}Contas, cartões e aplicações` : "Contas menos dívidas dos cartões"} />
      </dl>
      <p className="mt-3 text-xs text-muted-foreground">As despesas já descontam reembolsos.</p>
    </CardContent>
  </Card>;
}

function MonthlyResults({ id, currency, series, loading }: { id: string; currency: string; series: Series; loading: boolean }) {
  const average = useMemo(() => monthlyResults(series, currency).average, [series, currency]);
  const rows = useMemo(() => resultRows(series, currency), [series, currency]);
  return <Card id={id} className={target}>
    <CardHeader>
      <CardTitle><h3>Evolução mensal</h3></CardTitle>
      <CardDescription className={loading ? pendingText : undefined}>{average
        ? <>Média de {average.months === 1 ? "1 mês encerrado" : `${average.months} meses encerrados`}: <Money>{money(average.income, currency)}</Money> de receitas, <Money>{money(average.expense, currency)}</Money> de despesas e resultado de <Money>{money(average.net, currency)}</Money>.</>
        : "Receitas acima da linha, despesas abaixo e o resultado de cada mês."}</CardDescription>
    </CardHeader>
    <CardContent className="mt-auto">{loading ? <SeriesChartSkeleton /> : <div className={loadedFade}><ResultChart rows={rows} currency={currency} /></div>}</CardContent>
  </Card>;
}

function SpendingPace({ id, details, period, range, currency }: { id: string; details: ReportDetails | null; period: Period; range: ReportRange; currency: string }) {
  const previousPeriod = details?.previous?.period ?? null;
  const { points, reference } = useMemo(() => spendingPace(details?.days ?? [], details?.previous?.days ?? null, period, previousPeriod), [details, period, previousPeriod]);
  const currentLabel = periodLabel(period, range), previousLabel = previousPeriod && periodLabel(previousPeriod, range);
  const series = useMemo<ChartSeries[]>(() => [
    ...(previousLabel ? [{ key: "previous", label: previousLabel, color: "var(--chart-neutral)", type: "line" as const }] : []),
    { key: "current", label: currentLabel, color: "var(--chart-expense)", type: "line" },
  ], [currentLabel, previousLabel]);
  const rows = useMemo(() => points.map((point, index) => {
    const date = point.date ?? point.previousDate!;
    return {
      key: String(index), tick: range === "year" ? monthTick(date) : String(index + 1),
      title: range === "year" ? `Até ${formatDate(date).slice(0, 5)}` : `Até o dia ${index + 1}`,
      values: { current: point.current, previous: point.previous },
    };
  }), [points, range]);
  const ticks = rows.filter((_, index) => range === "year" ? points[index]!.date?.endsWith("-01") : index === 0 || (index + 1) % 5 === 0).map(row => row.key);
  const delta = reference?.delta;
  return <Card id={id} className={target}>
    <CardHeader>
      <CardTitle><h3>Ritmo de gastos</h3></CardTitle>
      <CardDescription className={details ? undefined : pendingText}>{!details ? "Despesas acumuladas dia a dia."
        : !reference ? "O período ainda não começou."
        : <>Até {formatDate(reference.date).slice(0, 5)}, <Money>{money(reference.current, currency)}</Money>{delta == null ? "." : delta === 0n ? `, igual a ${previousLabel} no mesmo ponto.` : <>: <Money>{money(delta < 0n ? -delta : delta, currency)}</Money>{reference.percent !== null && ` (${formatPercent(reference.percent < 0n ? -reference.percent : reference.percent)})`} {delta > 0n ? "a mais" : "a menos"} que {previousLabel} no mesmo ponto.</>}</>}</CardDescription>
    </CardHeader>
    <CardContent className="mt-auto">{details ? <div className={loadedFade}><SeriesChart series={series} rows={rows} currency={currency} ticks={ticks} rowHeader="Dia" ariaLabel={`Despesas acumuladas em ${currency}`} /></div> : <SeriesChartSkeleton shape="lines" legend={2} />}</CardContent>
  </Card>;
}

function MoneyFlow({ categories, currency, loading, onSelect }: { categories: CategoryReport[]; currency: string; loading: boolean; onSelect: Select }) {
  const flow = useMemo(() => moneyFlow(categories, currency), [categories, currency]);
  return <Card className="min-w-0">
    <CardHeader>
      <CardTitle><h3>Fluxo do dinheiro</h3></CardTitle>
      <CardDescription>De onde veio e para onde foi. Selecione uma categoria para ver as transações.</CardDescription>
    </CardHeader>
    <CardContent className="my-auto">{loading ? <MoneyFlowSkeleton /> : <div className={loadedFade}><MoneyFlowChart flow={flow} currency={currency} onSelect={category => onSelect(category)} /></div>}</CardContent>
  </Card>;
}

function CategoryBreakdown({ currency, categories, previous, comparing, range, loading, onSelect }: {
  currency: string; categories: CategoryReport[]; previous: ReportDetails["previous"]; comparing: boolean; range: ReportRange; loading: boolean; onSelect: Select;
}) {
  const [field, setField] = useState<CategoryField>("expenseMinor");
  const rows = categoryRanking(categories, previous?.categories ?? null, currency, field);
  const expense = field === "expenseMinor";

  return <Card id={`spending-by-category-${currency}`} className="min-w-0 scroll-mt-20">
    <CardHeader className="gap-2">
      <CardTitle><h3>{expense ? "Gastos por categoria" : "Receitas por categoria"}</h3></CardTitle>
      <CardDescription className={comparing ? "min-h-10 lg:min-h-5 xl:min-h-10" : undefined}>{previous ? `Variação em relação a ${periodLabel(previous.period, range)}. ` : ""}Selecione uma categoria para ver as transações.</CardDescription>
      <SegmentedControl label="Tipo de categoria" value={field} onChange={setField}
        items={[{ value: "expenseMinor", label: "Despesas" }, { value: "incomeMinor", label: "Receitas" }]} />
    </CardHeader>
    <CardContent aria-busy={loading}>
      {loading ? <CategorySkeleton detailed /> : !rows.length ? <p className="text-sm text-muted-foreground">{expense ? "Sem despesas por categoria neste período." : "Sem receitas por categoria neste período."}</p> : <>
        <ul className={`-mx-2 grid ${loadedFade}`}>{rows.map(row => <li key={row.id ?? "sem-categoria"}>
          <button type="button" onClick={() => onSelect({ id: row.id, name: row.name, field })}
            className="group grid w-full cursor-pointer gap-1.5 rounded-lg px-2 py-2 text-left hover:bg-muted/60 focus-visible:-outline-offset-2">
            <span className="flex items-baseline justify-between gap-3 text-sm">
              <span className="min-w-0 [overflow-wrap:anywhere]">{row.name}</span>
              <span className="flex shrink-0 items-center gap-1 text-xs tabular-nums">{money(row.current, currency)}<ChevronRightIcon aria-hidden="true" className="size-3.5 text-muted-foreground group-hover:text-foreground" /></span>
            </span>
            <span aria-hidden="true" className="h-1.5 overflow-hidden rounded-full bg-muted"><span className="share-bar block h-full w-full rounded-full bg-chart-1" style={{ transform: `scaleX(${Math.max(0, Math.min(100, row.share ?? 0)) / 100})` }} /></span>
            <span className="flex flex-wrap items-baseline justify-between gap-x-3 text-xs text-muted-foreground">
              <span>{row.share === null ? "—" : `${row.share.toLocaleString("pt-BR", { maximumFractionDigits: 1 })}% do total`}</span>
              {row.previous !== null && <Change before={row.previous} after={row.current} currency={currency} good={expense ? "down" : "up"} />}
            </span>
          </button>
        </li>)}</ul>
        {rows.some(row => row.current < 0n) && <p className="mt-3 text-xs text-muted-foreground">Valores negativos indicam mais reembolsos do que gastos e não aparecem nas barras.</p>}
      </>}
    </CardContent>
  </Card>;
}

/** Months the trend cards share: from the first movement to the current month. */
function usedTrends(trends: ReportTrend[]) {
  const today = todayCivil();
  const first = trends.findIndex(row => row.categories.length > 0);
  return first < 0 ? [] : trends.slice(first).filter(row => row.from <= today || row.categories.length > 0);
}

function CategoryTrend({ id, trends, currency }: { id: string; trends?: ReportTrend[]; currency: string }) {
  const { series, rows } = useMemo(() => {
    const months = usedTrends(trends ?? []);
    const { rows: top, others } = foldCategories(categoryMonths(months, currency, "expenseMinor"), categoryColors.length);
    const items = [
      ...top.map((row, index) => ({ key: `category-${index}`, label: row.name, color: categoryColors[index] ?? "var(--chart-neutral)", amounts: row.months })),
      ...(others ? [{ key: "others", label: `Outras ${others.count} categorias`, color: "var(--chart-neutral)", amounts: others.months }] : []),
    ];
    return {
      series: items.map(({ key, label, color }): ChartSeries => ({ key, label, color, type: "bar" })),
      rows: months.map((month, index) => ({ key: month.from, tick: monthTick(month.from), title: formatReportMonth(month.from), values: Object.fromEntries(items.map(item => [item.key, item.amounts[index] || null])) })),
    };
  }, [trends, currency]);
  return <Card id={id} className={target}>
    <CardHeader>
      <CardTitle><h3>Categorias ao longo do tempo</h3></CardTitle>
      <CardDescription>Despesas de cada mês, com as maiores categorias do intervalo em destaque.</CardDescription>
    </CardHeader>
    <CardContent>{trends ? <div className={loadedFade}><SeriesChart series={series} rows={rows} currency={currency} rowHeader="Mês" ariaLabel={`Despesas por categoria e mês em ${currency}`} /></div> : <SeriesChartSkeleton shape="stacked" legend={categoryColors.length} />}</CardContent>
  </Card>;
}

/** Desktop only: every month side by side, with the average of closed months. */
function MonthlyDetail({ series, trends, currency, onSelect }: { series: Series; trends?: ReportTrend[]; currency: string; onSelect: Select }) {
  if (!trends) return <Card className="min-w-0">
    <CardHeader>
      <CardTitle><h3>Detalhamento mensal</h3></CardTitle>
      <CardDescription>Receitas e despesas de cada mês por categoria.</CardDescription>
    </CardHeader>
    <CardContent><TableSkeleton /></CardContent>
  </Card>;
  const { months, average } = monthlyResults(series, currency);
  const windows = months.map(month => trends.find(row => row.from === month.from) ?? { ...month, categories: [] });
  if (!months.length) return null;
  const closed = months.flatMap((month, index) => month.closed ? [index] : []);
  const mean = (amounts: bigint[]) => closed.length ? divideRounded(closed.reduce((sum, index) => sum + amounts[index]!, 0n), closed.length) : null;
  const plain = (amount: bigint) => formatCurrencyMinor(amount.toString(), "").trim().replace(/^−\s+/, "−");
  const groups = (["incomeMinor", "expenseMinor"] as const).map(field => {
    const rows = categoryMonths(windows, currency, field);
    return {
      field, rows, label: field === "incomeMinor" ? "Receitas" : "Despesas",
      totals: months.map(month => field === "incomeMinor" ? month.income : month.expense),
      largest: rows.flatMap(row => row.months).reduce((max, value) => value > max ? value : max, 0n),
    };
  });
  const cell = "px-2 py-1.5 text-right text-xs whitespace-nowrap tabular-nums";
  const heading = "sticky left-0 z-10 bg-card px-2 py-1.5 text-left font-medium";
  const total = (label: string, amounts: bigint[], averageAmount: bigint | null | undefined, className = "") => <tr className="border-t border-border">
    <th scope="row" className={heading}>{label}</th>
    {amounts.map((amount, index) => <td key={months[index]!.from} className={`${cell} font-medium ${className}`}>{plain(amount)}</td>)}
    <td className={`${cell} border-l border-border font-medium`}>{averageAmount == null ? "—" : plain(averageAmount)}</td>
  </tr>;
  return <Card className="min-w-0">
    <CardHeader>
      <CardTitle><h3>Detalhamento mensal</h3></CardTitle>
      <CardDescription>Valores em {currency === "BRL" ? "reais" : currency}. Quanto mais forte o fundo, maior o valor no grupo. A média considera {closed.length === 1 ? "1 mês encerrado" : `${closed.length} meses encerrados`}.</CardDescription>
    </CardHeader>
    <CardContent className="overflow-x-auto">
      <table className={`w-full border-collapse text-sm ${loadedFade}`}>
        <thead><tr className="text-xs text-muted-foreground">
          <th scope="col" className={`${heading} font-normal`}>Categoria</th>
          {months.map(month => <th scope="col" key={month.from} className="px-2 py-1.5 text-right font-normal whitespace-nowrap">{formatReportMonth(month.from)}{!month.closed && <span className="sr-only"> (em andamento)</span>}</th>)}
          <th scope="col" className="border-l border-border px-2 py-1.5 text-right font-normal">Média</th>
        </tr></thead>
        {groups.map(({ field, rows, label, totals, largest }) => <tbody key={field}>
          {total(label, totals, field === "incomeMinor" ? average?.income : average?.expense, field === "incomeMinor" ? "text-success" : "text-destructive")}
          {rows.map(row => <tr key={row.id ?? "sem-categoria"}>
            <th scope="row" className="sticky left-0 z-10 max-w-56 truncate bg-card py-1.5 pr-2 pl-5 text-left font-normal text-muted-foreground" title={row.name}>{row.name}</th>
            {row.months.map((amount, index) => <td key={months[index]!.from} className="p-0.5">
              {amount === 0n ? <span className={`${cell} block text-muted-foreground`}>—</span>
                : <button type="button" aria-label={`${row.name}, ${formatReportMonth(months[index]!.from)}: ${money(amount, currency)}. Ver transações`}
                  onClick={() => onSelect({ id: row.id, name: row.name, field }, { from: months[index]!.from, to: months[index]!.to })}
                  className={`${cell} w-full cursor-pointer rounded-md hover:ring-1 hover:ring-foreground/40`}
                  style={{ backgroundColor: `color-mix(in oklab, var(${field === "incomeMinor" ? "--chart-income" : "--chart-expense"}) ${heat(amount, largest)}%, transparent)` }}>{plain(amount)}</button>}
            </td>)}
            <td className={`${cell} border-l border-border text-muted-foreground`}>{(value => value === null ? "—" : plain(value))(mean(row.months))}</td>
          </tr>)}
        </tbody>)}
        <tbody>
          {total("Resultado", months.map(month => month.net), average?.net)}
          <tr>
            <th scope="row" className={heading}>Taxa de poupança</th>
            {months.map(month => <td key={month.from} className={cell}>{month.rate === null ? "—" : formatPercent(month.rate)}</td>)}
            <td className={`${cell} border-l border-border`}>{(rate => rate == null ? "—" : formatPercent(rate))(average && savingRate(average.income, average.net))}</td>
          </tr>
        </tbody>
      </table>
    </CardContent>
  </Card>;
}

function heat(amount: bigint, largest: bigint) {
  return amount <= 0n || largest === 0n ? 0 : 6 + Number((amount * 34n) / largest);
}

const wealthSeries: ChartSeries[] = [
  { key: "invested", label: "Aplicações", color: "var(--chart-1)", type: "bar" },
  { key: "other", label: "Contas e cartões", color: "var(--chart-4)", type: "bar" },
  { key: "total", label: "Patrimônio", color: "var(--foreground)", type: "line" },
];
const balanceSeries: ChartSeries[] = [{ key: "total", label: "Patrimônio", color: "var(--chart-1)", type: "bar" }];
const transferSeries: ChartSeries[] = [
  { key: "in", label: "Transferido para corretoras", color: "var(--chart-1)", type: "bar" },
  { key: "out", label: "Transferido para o banco", color: "var(--chart-4)", type: "bar", below: true },
];
const returnSeries: ChartSeries[] = [
  { key: "income", label: "Rendimentos líquidos", color: "var(--chart-income)", type: "bar" },
  { key: "sales", label: "Ganho ou perda em saídas", color: "var(--chart-4)", type: "bar" },
];

/** Without the monthly data, only the totals of the period stay: empty charts would read as no movement. */
export function Wealth({ id, series, trends, investments, currency, loading, unavailable }: {
  id?: string; series: Series; trends?: ReportTrend[]; investments?: InvestmentSummary; currency: string; loading: boolean; unavailable: boolean;
}) {
  const invested = Boolean(investments?.accounts.length);
  // Small screens keep the period totals and leave the monthly bars to larger ones.
  const large = useMediaQuery("(min-width: 64rem)");
  const { wealth, transfers, returns, partial } = useMemo(() => {
    const today = todayCivil();
    const first = series.findIndex(row => Object.values(row.balancesByCurrency).some(value => value !== "0"));
    const months = (first < 0 ? [] : series.slice(first)).filter(row => row.from <= today).map(row => ({
      key: row.from, tick: monthTick(row.from), title: `${formatReportMonth(row.from)}, em ${formatDate(row.to)}`,
      balance: BigInt(row.balancesByCurrency[currency] ?? "0"), investments: trends?.find(item => item.from === row.from)?.investments,
    }));
    const known = months.flatMap(({ investments, balance: _balance, ...row }) => investments ? [{ row, investments }] : []);
    return {
      partial: known.some(({ investments }) => investments.incomplete),
      wealth: invested ? known.map(({ row, investments }) => {
        const total = BigInt(investments.knownFinancialWealthMinor), applied = BigInt(investments.investedMinor);
        return { ...row, values: { invested: applied, other: total - applied, total } };
      }) : months.map(({ balance, investments: _investments, ...row }) => ({ ...row, values: { total: balance } })),
      transfers: known.map(({ row, investments }) => ({ ...row, values: { in: BigInt(investments.contributionMinor), out: BigInt(investments.cashReturnMinor) } })),
      // The realized result already contains the income, so only the remainder is stacked on it.
      returns: known.map(({ row, investments }) => ({ ...row, values: { income: BigInt(investments.incomeMinor), sales: BigInt(investments.realizedMinor) - BigInt(investments.incomeMinor) } })),
    };
  }, [series, trends, currency, invested]);
  const change = wealth.length > 1 ? wealth.at(-1)!.values.total! - wealth[0]!.values.total! : null;
  const activity = investments?.consolidated.activity;
  const chart = (rows: ChartRow[], items: ChartSeries[], label: string) => loading ? <SeriesChartSkeleton shape={items.some(item => item.type === "line") ? "total" : "stacked"} legend={items.length > 1 ? items.length : 0} /> : <div className={loadedFade}><SeriesChart series={items} rows={rows} currency={currency} rowHeader="Mês" ariaLabel={`${label} por mês em ${currency}`} /></div>;
  // Balances come with the monthly series, so accounts without investments do not depend on the trends.
  const charts = loading || !unavailable || (!invested && series.length > 0);
  if (!charts && !invested) return null;
  return <div id={id} className={invested ? `scroll-mt-20 grid min-w-0 gap-3 sm:gap-4 lg:grid-cols-2 ${charts ? "xl:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)_minmax(0,1fr)]" : ""}` : "scroll-mt-20 grid min-w-0"}>
    {charts && <Card className={invested ? "min-w-0 lg:col-span-2 xl:col-span-1" : "min-w-0"}>
      <CardHeader>
        <CardTitle><h3>Evolução do patrimônio</h3></CardTitle>
        <CardDescription>{change !== null && <><Money>{signed(change, currency)}</Money> no intervalo. </>}{invested ? `Aplicações pelo último valor registrado em cada mês${partial ? ", com posições incompletas" : ""}.` : "Contas menos dívidas dos cartões no fim de cada mês."}</CardDescription>
      </CardHeader>
      <CardContent className="mt-auto">{chart(wealth, invested ? wealthSeries : balanceSeries, "Patrimônio")}</CardContent>
    </Card>}
    {invested && investments && <>
      <Card className="min-w-0">
        <CardHeader>
          <CardTitle><h3>Aportes e resgates</h3></CardTitle>
          <CardDescription>No período, <Money>{money(investments.consolidated.contributionMinor, currency)}</Money> para corretoras e <Money>{money(investments.consolidated.cashReturnMinor, currency)}</Money> de volta ao banco.</CardDescription>
        </CardHeader>
        {large && charts && <CardContent className="mt-auto">{chart(transfers, transferSeries, "Transferências com corretoras")}</CardContent>}
      </Card>
      <Card className="min-w-0">
        <CardHeader>
          <CardTitle><h3>Rendimentos</h3></CardTitle>
          <CardAction><Link href="/investments" className="-my-3 inline-flex min-h-11 items-center gap-1 text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline">Investimentos <ArrowRightIcon aria-hidden="true" className="size-3.5" /></Link></CardAction>
          <CardDescription>{activity ? <>No período, <Money>{money(activity.incomeMinor, currency)}</Money> de rendimentos e <Money>{money(activity.realizedMinor, currency)}</Money> de resultado realizado.</> : "Sem operações de ativos no período."}</CardDescription>
        </CardHeader>
        {large && charts && <CardContent className="mt-auto">{chart(returns, returnSeries, "Rendimentos e resultado realizado")}</CardContent>}
      </Card>
    </>}
  </div>;
}

/** Keeps the room the period sentence takes once it loads. */
const pendingText = "min-h-15 sm:min-h-10 lg:min-h-5 xl:min-h-10";

function Money({ children }: { children: string }) {
  return <span className="whitespace-nowrap text-foreground tabular-nums">{children}</span>;
}

function Change({ before, after, currency, good, amountOnly = false }: { before: bigint; after: bigint; currency: string; good: "up" | "down"; amountOnly?: boolean }) {
  const delta = after - before;
  if (delta === 0n) return <span>Sem variação</span>;
  const percent = amountOnly ? null : percentChangeBasisPoints(before, after);
  return <span className={`tabular-nums ${(delta > 0n) === (good === "up") ? "text-success" : "text-destructive"}`}>
    {signed(delta, currency)}{percent !== null && ` (${percent > 0n ? "+" : ""}${formatPercent(percent)})`}
  </span>;
}

function Metric({ label, value, detail, loading, className }: { label: string; value: string; detail?: ReactNode; loading: boolean; className?: string }) {
  return <div className="grid min-w-0 content-start gap-0.5">
    <dt className="text-sm text-muted-foreground">{label}</dt>
    <dd className={`text-lg font-medium tabular-nums [overflow-wrap:anywhere] ${className ?? ""}`}>{loading ? <Skeleton aria-label="Carregando valor" className="h-[1lh] w-3/4" /> : value}</dd>
    <dd className="min-h-[1lh] text-xs text-muted-foreground">{detail}</dd>
  </div>;
}

function periodDays({ from, to }: Period) {
  return Math.max(1, Math.floor((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000) + 1);
}
