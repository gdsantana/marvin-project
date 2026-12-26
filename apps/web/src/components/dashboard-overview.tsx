"use client";

import { useListArrival } from "@/hooks/use-list-arrival";
import { Tooltip } from "@base-ui/react/tooltip";
import { ArrowRightIcon, ChevronLeftIcon, ChevronRightIcon } from "lucide-react";
import Link from "next/link";
import { useId, useMemo, useRef, useState, type ReactNode } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Empty, EmptyDescription } from "@/components/ui/empty";
import { NativeSelect, NativeSelectOptGroup, NativeSelectOption } from "@/components/ui/native-select";
import { ResultChart } from "./report-charts";
import { resultRows, shownRange, type ResultInterval } from "./reports-data";
import { investmentAccounts, InvestmentSummaryCards } from "./investment-overview";
import { CategorySkeleton, ListSkeleton, loadedFade, SeriesChartSkeleton } from "./workspace-skeleton";
import { transactionAccounts, transactionAmount, transactionKindLabel, transactionTone, visibleTransactions } from "./transaction-list";
import { CategorySpendingList, rankedSpending } from "./category-spending-list";
import { DateRangeDialog, type DateRange } from "./date-range-select";
import { financialReportPeriod, formatDate, formatCurrencyMinor, formatReportMonth, offsetReportMonth, reportPeriod, todayCivil, type ReportMonth, type ReportRange } from "@/components/finance-format";
import type { CategoryReport } from "@finance/contracts";
import { accountTypeLabel, dueStatements, statementStatusLabel, type References, type ReportData, type TransactionOption } from "@/components/workspace-types";

export type DashboardSeriesPoint = Pick<ReportData, "from" | "to" | "incomeMinorByCurrency" | "expenseMinorByCurrency">;
export type DashboardCategory = Pick<CategoryReport, "currency" | "categoryId" | "categoryName" | "expenseMinor">;

export type DashboardOverviewProps = {
  csrf?: string;
  refreshReport?: () => void;
  referencesLoading?: boolean;
  references: References;
  newTransactionIds?: string[];
  report: ReportData | null;
  reportError: boolean;
  series: DashboardSeriesPoint[];
  categories: DashboardCategory[];
  analyticsLoading: boolean;
  analyticsUnavailable: boolean;
  period: DateRange;
  periodStatus?: string;
  financial?: boolean;
};

export function DashboardOverview({ csrf, refreshReport, referencesLoading = false, newTransactionIds = [], references, report, reportError, series, categories, analyticsLoading, analyticsUnavailable, period, periodStatus, financial = false }: DashboardOverviewProps) {
  const listRoot = useListArrival(newTransactionIds);
  const balances = Object.entries(report?.balancesByCurrency ?? {});
  const incomes = Object.entries(report?.incomeMinorByCurrency ?? {});
  const expenses = Object.entries(report?.expenseMinorByCurrency ?? {});
  const recent = [...visibleTransactions(references.transactions)].sort((a, b) => b.occurredOn.localeCompare(a.occurredOn)).slice(0, 8);
  const pendingStatements = references.statements
    .map(statement => ({ ...statement, remaining: safeMinor(statement.remainingMinor ?? "0") }))
    .filter(statement => statement.remaining > 0n)
    .sort((a, b) => Number(b.status === "overdue") - Number(a.status === "overdue") || a.dueOn.localeCompare(b.dueOn));
  const statementsDue = dueStatements(pendingStatements);
  const laterStatements = pendingStatements.filter(statement => !statementsDue.includes(statement));
  const hasCard = references.accounts.some(account => account.type === "credit_card");
  const balanceDate = period.to;
  const today = todayCivil();
  const future = period.from > today;
  const results: [string, string][] = [...new Set([...incomes, ...expenses].map(([currency]) => currency))].map(currency => [
    currency,
    (safeMinor(report?.incomeMinorByCurrency[currency] ?? "0") - safeMinor(report?.expenseMinorByCurrency[currency] ?? "0")).toString(),
  ]);
  const seriesTitle = financial ? "Evolução por ciclo" : "Evolução mensal";
  const loading = !report && !reportError;

  return <div ref={listRoot} className="flex flex-col gap-3 pb-6 sm:gap-4">
    <DashboardSummary balances={balances} incomes={incomes} expenses={expenses} results={results}
      loading={loading} reportError={reportError} periodStatus={periodStatus}
      balanceLabel={report?.investments?.accounts.length ? "Saldo líquido" : "Patrimônio"}
      balanceCaption={<>{balanceDate > today ? "Registrado até" : "Em"} <time dateTime={balanceDate}>{formatDate(balanceDate)}</time></>}
      description={future ? "Ciclo futuro. Valores já registrados." : undefined} />
    <DashboardCharts series={series} categories={categories} financial={financial} seriesTitle={seriesTitle}
      analyticsLoading={analyticsLoading} analyticsUnavailable={analyticsUnavailable} categoryLink="/reports#spending-by-category-BRL" />
    <div className="grid items-start gap-3 sm:gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.65fr)]">
      <div className="grid gap-3 sm:gap-4">
        <Card className="gap-1">
          <CardHeader className="flex flex-wrap items-center justify-between gap-x-3">
            <CardTitle><h2>Faturas a pagar</h2></CardTitle>
            {(hasCard || referencesLoading) && <DashboardLink href="/statements">Ver faturas</DashboardLink>}
          </CardHeader>
          <CardContent>
            {referencesLoading ? <><ListSkeleton rows={2} rowClassName="min-h-[53px]" /><div aria-hidden="true" className="flex h-[31px] items-end justify-between border-t"><Skeleton className="h-4 w-12" /><Skeleton className="h-4 w-20" /></div></> : statementsDue.length ? <ul className="divide-y divide-border">
              {statementsDue.map(statement => <li key={statement.id} className="flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-1 py-2">
                <div className="min-w-0">
                  <p className="break-words text-sm font-medium">{statement.cardAccountName}</p>
                  <p className={`text-xs ${statement.status === "overdue" ? "text-destructive" : "text-muted-foreground"}`}>
                    {statement.status === "overdue" ? "Venceu em" : `${statementStatusLabel(statement.status)} · Vence em`} <time dateTime={statement.dueOn}>{formatDate(statement.dueOn)}</time>
                  </p>
                </div>
                <span className="break-words text-sm tabular-nums">{formatCurrencyMinor(statement.remaining.toString(), statement.currency)}</span>
              </li>)}
            </ul> : <p className="text-sm text-muted-foreground">{hasCard ? "Nenhuma fatura pendente." : "Cadastre um cartão para acompanhar suas faturas."}</p>}
            {statementsDue.length > 0 && <dl className="grid gap-1 border-t pt-2.5 text-sm">
              <StatementTotals label="Total" statements={statementsDue} className="font-medium" />
              {laterStatements.length > 0 && <StatementTotals label={laterStatements.length === 1 ? "Próxima fatura já lançada" : `${laterStatements.length} faturas seguintes`} statements={laterStatements} className="text-muted-foreground" />}
            </dl>}
          </CardContent>
        </Card>
        <Card className="gap-1">
          <CardHeader className="flex flex-wrap items-center justify-between gap-x-3">
            <CardTitle><h2>Saldos atuais</h2></CardTitle>
            <DashboardLink href="/accounts">Ver contas</DashboardLink>
          </CardHeader>
          <CardContent>
            {referencesLoading ? <ListSkeleton rows={4} rowClassName="min-h-[53px]" /> : references.accounts.length ? <ul className="divide-y divide-border">{references.accounts.map(account => <li key={account.id} className="flex min-w-0 items-center justify-between gap-3 py-2">
              <div className="min-w-0"><p className="truncate text-sm font-medium">{account.name}</p><p className="text-xs text-muted-foreground">{accountTypeLabel(account.type)}</p></div>
              <span className={`max-w-[55%] text-right text-sm tabular-nums [overflow-wrap:anywhere] ${account.type !== "credit_card" && BigInt(account.balanceMinor) < 0n ? "text-destructive" : ""}`}>{formatCurrencyMinor(account.balanceMinor, account.currency)}</span>
            </li>)}</ul> : <EmptyPanel text="Adicione uma conta para acompanhar seus saldos." />}
          </CardContent>
        </Card>
      </div>
      <Card className="gap-1">
        <CardHeader className="flex flex-wrap items-center justify-between gap-x-3">
          <CardTitle><h2>Últimas movimentações</h2></CardTitle>
          <DashboardLink href="/entries">Ver todas</DashboardLink>
        </CardHeader>
        <CardContent>
          {referencesLoading ? <ListSkeleton rows={8} rowClassName="min-h-[53px]" /> : recent.length ? <ul className="divide-y divide-border">{recent.map(transaction => <TransactionRow key={transaction.id} isNew={newTransactionIds.includes(transaction.id)} transaction={transaction} />)}</ul> : <EmptyPanel text="Nenhum lançamento registrado." />}
        </CardContent>
      </Card>
    </div>
    {report?.investments && <InvestmentSummaryCards investment={report.investments}
      accounts={investmentAccounts(report.investments, references)} categories={references.categories}
      csrf={csrf} refreshReport={refreshReport} />}
  </div>;
}

function StatementTotals({ label, statements, className }: { label: string; statements: { currency: string; remaining: bigint }[]; className?: string }) {
  const totals = new Map<string, bigint>();
  for (const { currency, remaining } of statements) totals.set(currency, (totals.get(currency) ?? 0n) + remaining);
  return <div className={`flex flex-wrap justify-between gap-x-3 ${className ?? ""}`}>
    <dt>{label}</dt>
    {[...totals].map(([currency, total]) => <dd key={currency} className="tabular-nums [overflow-wrap:anywhere]">{formatCurrencyMinor(total.toString(), currency)}</dd>)}
  </div>;
}

function DashboardLink({ href, children }: { href: string; children: string }) {
  return <Link href={href} className="inline-flex min-h-11 w-fit items-center gap-1 text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline">{children}<ArrowRightIcon aria-hidden="true" className="size-3.5" /></Link>;
}

type PeriodSelectProps = { label?: string; datesTooltip?: boolean } & (
  | { range: ReportRange; setRange: (range: ReportRange) => void; allowCustom?: false; cycleStartDay?: number }
  | { range: ReportRange | DateRange; setRange: (range: ReportRange | DateRange) => void; allowCustom: true }
);

export function DashboardPeriodSelect({ label = "Período do resumo", datesTooltip = false, ...props }: PeriodSelectProps) {
  const [customOpen, setCustomOpen] = useState(false);
  const selectRef = useRef<HTMLSelectElement>(null);
  const datesId = useId();
  const now = new Date();
  const cycleStartDay = props.allowCustom ? undefined : props.cycleStartDay;
  const financial = cycleStartDay !== undefined;
  const getPeriod = (range: ReportRange) => financial ? financialReportPeriod(range, cycleStartDay, now) : reportPeriod(range, now);
  const range = typeof props.range === "string" ? props.range : "custom";
  const custom = typeof props.range === "object" ? props.range : null;
  const period = typeof props.range === "string" ? getPeriod(props.range) : props.range;
  const { from, to } = period;
  const currentPeriod = getPeriod("month");
  const currentMonth = financial ? currentPeriod.to : currentPeriod.from;
  const anchor = range === "year" ? currentMonth : financial ? to : from;
  const presets: ReportRange[] = financial ? ["month", "last-month"] : ["month", "last-month", "year"];
  const periods = range === "custom" || presets.includes(range) ? presets : [range, ...presets];
  const arrowClass = "inline-flex size-(--control-height) shrink-0 items-center justify-center rounded-lg text-muted-foreground hover:bg-background hover:text-foreground disabled:opacity-35 disabled:hover:bg-transparent";

  function selectMonth(month: ReportMonth) {
    if (month === offsetReportMonth(currentMonth, 0)) props.setRange("month");
    else if (month === offsetReportMonth(currentMonth, -1)) props.setRange("last-month");
    else props.setRange(month);
  }

  const navigation = <div role="group" aria-label="Navegação por período" className="flex shrink-0 items-center gap-0.5 rounded-lg bg-muted">
    <button type="button" aria-label={financial ? "Ciclo anterior" : "Mês anterior"} className={arrowClass} disabled={Boolean(custom) || anchor.slice(0, 7) <= "0001-01"} onClick={() => selectMonth(offsetReportMonth(anchor, -1))}>
      <ChevronLeftIcon className="size-3.5" aria-hidden="true" />
    </button>
    <NativeSelect ref={selectRef} className={`${custom ? "w-24 min-[360px]:w-28" : "w-20 min-[360px]:w-24"} [&>svg]:hidden [&>select]:border-transparent [&>select]:bg-transparent [&>select]:px-1 [&>select]:justify-center [&>select]:text-center [&>select]:text-sm [&>select]:font-medium [&>select:hover]:bg-background`} aria-label={label} aria-describedby={datesId} title={custom ? `${formatDate(from)} a ${formatDate(to)}` : undefined} value={range} onChange={event => {
      const value = event.target.value;
      if (value === "edit-custom") setCustomOpen(true);
      else if (value !== "custom") props.setRange(value as ReportRange);
    }}>
      {custom && <NativeSelectOptGroup label={`${formatDate(from)} a ${formatDate(to)}`}><NativeSelectOption value="custom">{formatCustomPeriod(custom)}</NativeSelectOption></NativeSelectOptGroup>}
      {periods.map(value => {
        const period = getPeriod(value);
        const label = value === "year" ? `Ano ${period.from.slice(0, 4)}` : formatReportMonth(financial ? period.to : period.from);
        return <NativeSelectOptGroup key={value} label={`${formatDate(period.from)} a ${formatDate(period.to)}`}><NativeSelectOption value={value}>{label}</NativeSelectOption></NativeSelectOptGroup>;
      })}
      {props.allowCustom && <NativeSelectOption value="edit-custom">Período personalizado…</NativeSelectOption>}
    </NativeSelect>
    <button type="button" aria-label={financial ? "Próximo ciclo" : "Próximo mês"} className={arrowClass} disabled={Boolean(custom) || (financial ? anchor.slice(0, 7) >= "9999-12" : anchor >= currentMonth)} onClick={() => selectMonth(offsetReportMonth(anchor, 1))}>
      <ChevronRightIcon className="size-3.5" aria-hidden="true" />
    </button>
  </div>;
  return <>
    {datesTooltip ? <Tooltip.Root>
      <Tooltip.Trigger render={navigation} delay={350} />
      <Tooltip.Portal>
        <Tooltip.Positioner side="bottom" sideOffset={6} className="z-50">
          <Tooltip.Popup role="tooltip" className="rounded-lg border bg-popover px-2.5 py-1.5 text-xs whitespace-nowrap text-popover-foreground shadow-sm tabular-nums">
            {formatDate(from)} a {formatDate(to)}
          </Tooltip.Popup>
        </Tooltip.Positioner>
      </Tooltip.Portal>
    </Tooltip.Root> : navigation}
    <span id={datesId} aria-live="polite" className="sr-only"><time dateTime={from}>{formatDate(from)}</time> a <time dateTime={to}>{formatDate(to)}</time></span>
    {props.allowCustom && <DateRangeDialog open={customOpen} onOpenChange={setCustomOpen} value={period} onChange={props.setRange} finalFocus={selectRef} />}
  </>;
}

function formatCustomPeriod({ from, to }: DateRange) {
  if (from === to) return formatDate(from);
  if (from.slice(0, 7) === to.slice(0, 7)) {
    const month = formatReportMonth(from).split(" ")[0]?.toLocaleLowerCase("pt-BR");
    return `${from.slice(-2)}–${to.slice(-2)} ${month}`;
  }
  return `${formatDate(from).slice(0, 5)}–${formatDate(to).slice(0, 5)}`;
}

function MonthlyBalanceChart({ series, financial, daily }: { series: DashboardSeriesPoint[]; financial: boolean; daily: boolean }) {
  const currencies = [...new Set(series.flatMap(point => [...Object.keys(point.incomeMinorByCurrency), ...Object.keys(point.expenseMinorByCurrency)]))].sort();
  if (!series.length || !currencies.length) return <EmptyPanel text="Nenhuma movimentação para comparar." />;
  const interval = daily ? "day" : financial ? "cycle" : "month";

  return <div className="grid gap-5">
    {currencies.map(currency => {
      return <section key={currency} aria-label={`Evolução ${daily ? "diária" : financial ? "por ciclo" : "mensal"} em ${currency}`} className="min-w-0">
        {currencies.length > 1 && <p className="mb-2 text-xs text-muted-foreground">{currency}</p>}
        <ResultPanel series={series} currency={currency} interval={interval} />
      </section>;
    })}
    {series.some(point => Object.values(point.expenseMinorByCurrency).some(amount => safeMinor(amount) < 0n)) && <p className="text-xs text-muted-foreground">Reembolsos maiores que os gastos aparecem acima de zero.</p>}
  </div>;
}

function ResultPanel({ series, currency, interval }: { series: DashboardSeriesPoint[]; currency: string; interval: ResultInterval }) {
  const rows = useMemo(() => resultRows(series, currency, interval), [series, currency, interval]);
  return <ResultChart rows={rows} currency={currency} interval={interval} />;
}

function CategoryDistribution({ categories }: { categories: DashboardCategory[] }) {
  const currencies = [...new Set(rankedSpending(categories).length ? categories.map(item => item.currency) : [])].sort();
  if (!currencies.length) return <EmptyPanel text="Não há despesas por categoria neste período." />;

  return <div className="grid gap-4">
    {currencies.map(currency => <section key={currency} aria-label={`Gastos por categoria em ${currency}`}>
      {currencies.length > 1 && <p className="mb-2 text-xs text-muted-foreground">{currency}</p>}
      <CategorySpendingList rows={categories.filter(item => item.currency === currency)} currency={currency} limit={6} />
    </section>)}
  </div>;
}

export function DashboardSummary({ balances, incomes, expenses, results, loading, reportError, periodStatus, balanceLabel, balanceCaption, description }: {
  balances: [string, string][]; incomes: [string, string][]; expenses: [string, string][]; results: [string, string][];
  loading: boolean; reportError: boolean; periodStatus?: string; balanceLabel: string; balanceCaption?: ReactNode; description?: ReactNode;
}) {
  return <Card size="sm" className="gap-2 px-1">
    <CardHeader>
      <div className="flex flex-wrap items-baseline justify-between gap-x-3">
        <CardTitle><h2>Resumo do período</h2></CardTitle>
        {periodStatus && <p role="status" className="text-xs text-muted-foreground">{periodStatus}</p>}
      </div>
      {description && <CardDescription>{description}</CardDescription>}
    </CardHeader>
    <CardContent className="grid grid-cols-2 items-start gap-x-3 gap-y-3 sm:gap-x-4 lg:grid-cols-4">
      <div className="grid min-w-0 gap-0.5">
        <p className="text-sm text-muted-foreground">{balanceLabel}</p>
        <SummaryValues loading={loading} values={balances} unavailable={reportError} className="text-lg text-foreground" />
        {balanceCaption && <p className="text-xs text-muted-foreground">{balanceCaption}</p>}
      </div>
      <div className="grid min-w-0 gap-0.5">
        <p className="text-sm text-muted-foreground">Receitas</p>
        <SummaryValues loading={loading} values={incomes} unavailable={reportError} className="text-lg text-success" />
      </div>
      <div className="grid min-w-0 gap-0.5">
        <p className="text-sm text-muted-foreground">Despesas</p>
        <SummaryValues loading={loading} values={expenses} unavailable={reportError} className="text-lg text-destructive" />
      </div>
      <div className="grid min-w-0 gap-0.5">
        <p className="text-sm text-muted-foreground">Resultado</p>
        <SummaryValues loading={loading} values={results} unavailable={reportError} className="text-lg text-foreground" />
      </div>
    </CardContent>
  </Card>;
}

export function DashboardCharts({ series, categories, financial = false, daily = false, seriesTitle, analyticsLoading, analyticsUnavailable, categoryLink }: {
  series: DashboardSeriesPoint[]; categories: DashboardCategory[]; financial?: boolean; daily?: boolean; seriesTitle: string;
  analyticsLoading: boolean; analyticsUnavailable: boolean; categoryLink?: string;
}) {
  const range = shownRange(series, daily ? "day" : financial ? "cycle" : "month");
  return <div className="grid gap-3 sm:gap-4 xl:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]">
    <Card>
      <CardHeader>
        <CardTitle><h2>{seriesTitle}</h2></CardTitle>
        {analyticsLoading ? <Skeleton aria-hidden="true" className="my-0.5 h-4 w-44" /> : range && <p className="text-sm text-muted-foreground">{formatDate(range.from)} a {formatDate(range.to)}</p>}
      </CardHeader>
      <CardContent className="min-h-64 lg:min-h-72">{analyticsLoading ? <SeriesChartSkeleton shape={daily ? "daily" : "result"} legend={daily ? 2 : 3} /> : analyticsUnavailable ? <EmptyPanel text="Não foi possível carregar a evolução do período." /> : <div className={loadedFade}><MonthlyBalanceChart series={series} financial={financial} daily={daily} /></div>}</CardContent>
    </Card>
    <Card className="gap-1">
      <CardHeader className="flex flex-wrap items-center justify-between gap-x-3">
        <CardTitle><h2>Gastos por categoria</h2></CardTitle>
        {categoryLink && <DashboardLink href={categoryLink}>Ver relatório</DashboardLink>}
      </CardHeader>
      <CardContent className="@container">
        {analyticsLoading ? <CategorySkeleton /> : analyticsUnavailable ? <EmptyPanel text="Os gastos por categoria não estão disponíveis no momento." /> : <div className={loadedFade}><CategoryDistribution categories={categories} /></div>}
      </CardContent>
    </Card>
  </div>;
}

function safeMinor(value: string) {
  try { return BigInt(value); } catch { return 0n; }
}

function SummaryValues({ values, unavailable, className, loading }: { loading: boolean; values: [string, string][]; unavailable: boolean; className: string }) {
  if (loading) return <div role="status" className={className}><span className="sr-only">Carregando indicador</span><Skeleton aria-hidden="true" className="h-[1lh] w-3/4" /></div>;
  if (unavailable) return <p className={`${className} text-muted-foreground`}>—<span className="sr-only">Indisponível</span></p>;
  if (!values.length) return <p className={`${className} text-muted-foreground`}>—<span className="sr-only">Sem movimentações</span></p>;
  return <div className="grid min-w-0 gap-1">{values.map(([currency, amount]) => <p key={currency} className={`[overflow-wrap:anywhere] font-medium tracking-tight tabular-nums ${className}`}>{formatCurrencyMinor(amount, currency)}</p>)}</div>;
}

function TransactionRow({ transaction, isNew }: { transaction: TransactionOption; isNew: boolean }) {
  const amount = transactionAmount(transaction);
  const category = transaction.allocations?.find(item => item.categoryName)?.categoryName;
  const detail = [formatDate(transaction.occurredOn), category ?? transactionKindLabel(transaction), transactionAccounts(transaction)].filter(Boolean).join(" · ");
  return <li data-transaction-id={transaction.id} className={`flex min-w-0 items-center justify-between gap-3 py-2 ${isNew ? "new-transaction" : ""}`}>
    <div className="min-w-0"><p className="truncate text-sm font-medium">{transaction.description}</p><p className="truncate text-xs text-muted-foreground">{detail}</p></div>
    {amount && <span className={`max-w-[44%] shrink-0 text-right text-sm tabular-nums [overflow-wrap:anywhere] ${transactionTone(transaction)}`}>{amount}</span>}
  </li>;
}

function EmptyPanel({ text }: { text: string }) {
  return <Empty className="min-h-28 gap-2 p-4"><EmptyDescription>{text}</EmptyDescription></Empty>;
}
