"use client";

import { useState, type ReactNode } from "react";
import { investmentCategorySchema, type InvestmentScope, type InvestmentSummary } from "@finance/contracts";
import { Dialog, DialogContent, DialogTitle, DialogTrigger } from "./ui/dialog";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { NativeSelect } from "@/components/ui/native-select";
import { Skeleton } from "@/components/ui/skeleton";
import { formatCurrencyMinor, formatDate } from "./finance-format";
import { DistributionDonut } from "./finance-charts";
import { DonutSkeleton, ListSkeleton, loadedFade } from "./workspace-skeleton";
import { EmergencyReserve } from "./emergency-reserve";
import { InvestmentLots } from "./investment-lots";
import { InvestmentPositions } from "./investment-positions";
import { investmentCategoryLabels } from "./investment-categories";
import type { References } from "./workspace-types";

const colors = ["var(--chart-1)", "var(--chart-2)", "var(--chart-3)", "var(--chart-4)"];
const brl = (minor: string | bigint) => formatCurrencyMinor(String(minor), "BRL");

export function WealthComposition({ investment, to }: { investment: InvestmentSummary; to: string }) {
  const { portfolio, checkingCashMinor, knownFinancialWealthMinor } = investment;
  const parts = [
    { label: "Carteira de longo prazo", amount: BigInt(portfolio.strategic.amountMinor), fill: colors[0] },
    { label: "Reserva de emergência", amount: BigInt(portfolio.reserve.amountMinor), fill: colors[1] },
    ...(checkingCashMinor === undefined ? [] : [{ label: "Conta corrente", amount: BigInt(checkingCashMinor), fill: colors[2] }]),
  ];
  const total = parts.reduce((sum, part) => sum + part.amount, 0n);
  const showShares = total > 0n && parts.every(part => part.amount >= 0n);
  const other = BigInt(knownFinancialWealthMinor) - total;
  const totalLabel = portfolio.incomplete ? "Total parcial" : "Total líquido";
  return <Card className="min-w-0 gap-3">
    <CardHeader className="flex flex-wrap items-center justify-between gap-x-3">
      <CardTitle><h2>Patrimônio total</h2></CardTitle>
      <time className="text-muted-foreground" dateTime={to}>{formatDate(to)}</time>
    </CardHeader>
    <CardContent className="@container grid min-w-0 gap-4 tabular-nums [overflow-wrap:anywhere]">
      {showShares ? <DistributionDonut currency="BRL" totalLabel={totalLabel} centerMinor={knownFinancialWealthMinor}
        ariaLabel={checkingCashMinor === undefined ? "Distribuição das aplicações" : "Distribuição das aplicações e da conta corrente"}
        rows={parts.map(({ label, amount, fill }) => ({ id: label, label, amountMinor: amount.toString(), fill }))} />
        : <>
          <p>{totalLabel} <strong className="tabular-nums">{brl(knownFinancialWealthMinor)}</strong></p>
          <dl className="divide-y">
            {parts.map(({ label, amount }) => <div key={label} className="flex flex-wrap justify-between gap-x-2 py-1.5 text-xs">
              <dt>{label}</dt><dd className="tabular-nums">{brl(amount)}</dd>
            </div>)}
          </dl>
        </>}
      {other !== 0n && <dl className="grid gap-1 text-xs text-muted-foreground">
        <div className="flex flex-wrap justify-between gap-x-2">
          <dt>{checkingCashMinor === undefined ? "Aplicações" : "Aplicações e conta corrente"}{showShares && " (base dos percentuais)"}</dt>
          <dd className="tabular-nums">{brl(total)}</dd>
        </div>
        <div className="flex flex-wrap justify-between gap-x-2">
          <dt>Demais saldos líquidos</dt><dd className="tabular-nums">{brl(other)}</dd>
        </div>
      </dl>}
    </CardContent>
  </Card>;
}

export function InvestmentAllocationCard({ allocation, incomplete = false, purpose = "strategic", referenceOn, control, gainMinor }: {
  incomplete?: boolean; allocation?: InvestmentScope["openingByCategory"]; purpose?: "strategic" | "reserve"; referenceOn?: string;
  control?: ReactNode; gainMinor?: string | null;
}) {
  const rows = investmentCategorySchema.options.flatMap((category, index) => {
    const amount = BigInt(allocation?.[category] ?? 0);
    return amount === 0n ? [] : [{ label: investmentCategoryLabels[category], amount, fill: colors[index] }];
  });
  const total = rows.reduce((sum, row) => sum + row.amount, 0n);
  const showGain = gainMinor != null && (total > 0n || gainMinor !== "0");
  return <Card className="min-w-0 gap-2 [--card-spacing:1.25rem]">
    <CardHeader className="flex flex-wrap items-center justify-between gap-2">
      <CardTitle className="min-w-0 max-w-full">{control ? <><h2 className="sr-only">Distribuição por classe</h2>{control}</>
        : <h2>{purpose === "strategic" ? "Carteira de longo prazo" : "Reserva de emergência"}</h2>}</CardTitle>
      {referenceOn && <time className="text-muted-foreground" dateTime={referenceOn}>{formatDate(referenceOn)}</time>}
      {incomplete && <span className="text-muted-foreground">Parcial<span className="sr-only">, apenas as classes informadas</span></span>}
    </CardHeader>
    <CardContent className="@container grid flex-1 content-center gap-2">
      {total > 0n ? <DistributionDonut portfolio rows={rows.map(row => ({ ...row, id: row.label, amountMinor: row.amount.toString() }))}
        currency="BRL" totalLabel={incomplete ? "Total parcial" : "Total"} ariaLabel="Distribuição por classe" />
        : <p className="text-muted-foreground">Nenhum valor aplicado foi informado para esta finalidade.</p>}
      {showGain && <p className="flex flex-wrap justify-between gap-2 text-muted-foreground">Rendimento acumulado <span className="tabular-nums">{brl(gainMinor)}</span></p>}
    </CardContent>
  </Card>;
}

function InvestmentMetrics({ metrics }: { metrics: { label: string; amount: string; count?: number }[] }) {
  return <dl className="grid grid-cols-2 gap-3">
    {metrics.map(({ label, amount, count }) => <div key={label} className="min-w-0">
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd className="text-sm font-medium tabular-nums [overflow-wrap:anywhere]">{formatCurrencyMinor(amount, "BRL")}</dd>
      {count !== undefined && <dd className="text-xs text-muted-foreground">{count} {count === 1 ? "transferência" : "transferências"}</dd>}
    </div>)}
  </dl>;
}

export function InvestmentCashSummary({ scope, bankCashMinor, to, embedded }: { embedded?: boolean; scope: InvestmentScope; bankCashMinor?: string; to: string }) {
  const { activity } = scope;
  const metrics = [
    ...(bankCashMinor === undefined ? [] : [{ label: "Corrente e poupança", amount: bankCashMinor }]),
    { label: "Saldo nas corretoras", amount: scope.cashMinor },
    { label: "Transferido para corretoras", amount: scope.contributionMinor, count: scope.contributionCount },
    { label: "Transferido para o banco", amount: scope.cashReturnMinor, count: scope.cashReturnCount },
  ];
  return <Card className={embedded ? "min-w-0 rounded-none py-0 ring-0 [--card-spacing:0px] gap-3" : "min-w-0 gap-3"}>
    <CardHeader><CardTitle><h2>Caixa e movimentações</h2></CardTitle>
      <CardDescription>Saldos em <time dateTime={to}>{formatDate(to)}</time> · Transferências do período</CardDescription>
    </CardHeader>
    <CardContent>
      <InvestmentMetrics metrics={metrics} />
      <div className="mt-4 grid gap-2 border-t pt-4">
        <h3 className="text-sm font-medium">Investimentos no período</h3>
        {activity ? <>
          <InvestmentMetrics metrics={[
            { label: embedded ? "Compras de ativos" : "Aportes em ativos", amount: activity.purchasesMinor },
            { label: "Vendas e resgates", amount: activity.exitsMinor },
            { label: "Rendimentos líquidos", amount: activity.incomeMinor },
            { label: "Resultado realizado", amount: activity.realizedMinor },
          ]} />
          <p className="text-xs text-muted-foreground">Os aportes incluem os custos de compra. O resultado realizado já inclui os rendimentos líquidos.</p>
        </> : <p className="text-sm text-muted-foreground">Sem operações de ativos no período.</p>}
      </div>
    </CardContent>
  </Card>;
}

export function investmentAccounts(investment: InvestmentSummary, references: Pick<References, "accounts" | "institutions">) {
  const institutions = new Map(references.institutions.map(item => [item.id, item.name]));
  const brokers = new Map(references.accounts.map(item => [item.id, institutions.get(item.institutionId ?? "")]));
  return investment.accounts.map(account => {
    const broker = brokers.get(account.accountId);
    const label = broker ? `${broker} · ${account.name}` : account.name;
    const ambiguous = !broker || investment.accounts.some(other => other.accountId !== account.accountId
      && other.name === account.name && brokers.get(other.accountId) === broker);
    return { ...account, name: ambiguous ? `${label} · ${account.accountId.slice(0, 8)}` : label };
  });
}

type InvestmentReferences = Pick<References, "accounts" | "institutions" | "categories">;

export function InvestmentAccountFilter({ investment, references, value, onChange }: {
  investment?: InvestmentSummary; references: InvestmentReferences; value: string; onChange: (id: string) => void;
}) {
  const accounts = investment ? investmentAccounts(investment, references) : [];
  return <NativeSelect aria-label="Conta de investimento" value={value} disabled={!accounts.length}
    className="min-w-0 flex-1 lg:w-44 lg:flex-none max-[360px]:[&>select]:pl-1.5 max-[360px]:[&>select]:text-xs [&>select]:bg-transparent [&>select]:text-sm"
    onChange={event => onChange(event.target.value)}>
    <option value="">Todas as contas</option>
    {accounts.map(account => <option key={account.accountId} value={account.accountId}>{account.name}</option>)}
  </NativeSelect>;
}

function Indicator({ title, amount, caption, details }: {
  title: string; amount: string; caption: string; details?: ReactNode;
}) {
  const content = <>
    <span className="text-muted-foreground">{title}</span>
    <strong className="text-2xl leading-tight font-semibold tracking-tight tabular-nums [overflow-wrap:anywhere]">{brl(amount)}</strong>
    <span className="text-xs text-muted-foreground">{caption}</span>
  </>;
  return <Card className="min-w-0 gap-0 py-0">
    {details ? <Dialog>
      <DialogTrigger aria-label={`Consultar composição do patrimônio líquido, ${brl(amount)}, ${caption}`}
        className="grid h-full cursor-pointer content-start gap-1 p-4 text-left hover:bg-muted/40 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring">{content}</DialogTrigger>
      <DialogContent className="sm:max-w-2xl">
        <DialogTitle>Composição do patrimônio</DialogTitle>
        {details}
      </DialogContent>
    </Dialog> : <div className="grid h-full content-start gap-1 p-4">{content}</div>}
  </Card>;
}

const indicatorGrid = "grid auto-rows-fr gap-4 @lg:grid-cols-2 @lg:[&>*:last-child]:col-span-2 @4xl:grid-cols-3 @4xl:[&>*:last-child]:col-span-1";
const portfolioGrid = "grid min-w-0 gap-4 @3xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]";

function InvestmentSkeleton() {
  return <div role="status" aria-label="Carregando investimentos" className="@container grid min-w-0 gap-4 pb-6">
    <div className={indicatorGrid}>
      {[0, 1, 2].map(item => <Card key={item} className="min-w-0 gap-0 py-0"><div className="grid content-start gap-1 p-4">
        <Skeleton className="my-0.5 h-4 w-28" /><Skeleton className="my-0.5 h-[26px] w-40" /><Skeleton className="my-0.5 h-3 w-32" />
      </div></Card>)}
    </div>
    <div className={portfolioGrid}>
      <Card className="min-w-0 gap-2 [--card-spacing:1.25rem]">
        <CardHeader><Skeleton className="h-[calc(var(--control-height)-0.75rem)] w-44" /></CardHeader>
        <CardContent className="@container grid flex-1 content-center">
          <div className="grid items-center gap-3 @min-[33rem]:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
            <DonutSkeleton portfolio /><ListSkeleton compact rows={3} rowClassName="h-[29px] py-0" />
          </div>
        </CardContent>
      </Card>
      <Card className="min-w-0 gap-4 [--card-spacing:1.25rem]">
        <CardHeader><Skeleton className="h-6 w-44" /></CardHeader>
        <CardContent className="grid min-w-0 gap-4">
          <Skeleton className="h-[30px] w-36" />
          <div className="flex justify-between"><Skeleton className="h-5 w-28" /><Skeleton className="h-5 w-10" /></div>
          <Skeleton className="h-2.5 w-full rounded-full" />
          <div className="grid grid-cols-2 gap-4"><Skeleton className="h-10 w-24" /><Skeleton className="h-10 w-24" /><Skeleton className="col-span-2 h-5 w-full" /></div>
        </CardContent>
      </Card>
    </div>
    <Skeleton className="h-56" />
  </div>;
}

export function InvestmentSummaryCards({ investment, accounts, selected, categories, csrf, refreshReport }: {
  investment: InvestmentSummary; accounts: InvestmentSummary["accounts"]; selected?: InvestmentSummary["accounts"][number];
  categories: InvestmentReferences["categories"]; csrf?: string; refreshReport?: () => void;
}) {
  const [purpose, setPurpose] = useState<"strategic" | "reserve">("strategic");
  const portfolio = (selected ?? investment).portfolio;
  return <div className="@container min-w-0">
    <div className={portfolioGrid}>
      <InvestmentAllocationCard incomplete={portfolio.incomplete} allocation={portfolio[purpose].byCategory}
        gainMinor={portfolio[purpose].gainMinor}
        control={<NativeSelect aria-label="Finalidade da distribuição" value={purpose}
          className="-my-1.5 -ml-2.5 max-w-[calc(100%+0.625rem)] [&>select]:border-transparent [&>select]:bg-transparent [&>select]:text-base [&>select]:font-medium"
          onChange={event => setPurpose(event.target.value === "reserve" ? "reserve" : "strategic")}>
          <option value="strategic">Carteira de longo prazo</option>
          <option value="reserve">Reserva de emergência</option>
        </NativeSelect>} />
      <EmergencyReserve selectedId={selected?.accountId} investment={investment} accounts={accounts} refreshReport={refreshReport}
        categories={categories} csrf={csrf} />
    </div>
  </div>;
}

export function InvestmentOverview({ investment, references, from, to, loading, createDisabled, accountId, refreshReport, csrf, reloadToken }: {
  references: InvestmentReferences; accountId: string; from: string;
  investment?: InvestmentSummary; to: string; loading: boolean; createDisabled: boolean; refreshReport: () => void; csrf: string; reloadToken: number;
}) {
  const [tab, setTab] = useState("positions");
  const [historyId, setHistoryId] = useState("");
  if (loading && !investment) return <InvestmentSkeleton />;
  if (!investment) return <p className="text-muted-foreground">Sem investimentos neste período. Para cadastrar uma conta, abra Outras operações.</p>;
  const accounts = investmentAccounts(investment, references);
  const selected = accounts.find(account => account.accountId === accountId);
  const history = selected ?? accounts.find(account => account.accountId === historyId) ?? accounts[0];
  const portfolio = (selected ?? investment).portfolio;
  const invested = BigInt(portfolio.strategic.amountMinor) + BigInt(portfolio.reserve.amountMinor);
  const writeToken = createDisabled ? undefined : csrf;
  return <div className={`@container grid min-w-0 gap-4 pb-6 ${loadedFade}`}>
    <div className={indicatorGrid}>
      <Indicator title="Patrimônio líquido" amount={investment.knownFinancialWealthMinor}
        caption={`${investment.portfolio.incomplete ? "Parcial · " : ""}Em ${formatDate(to)}`}
        details={<WealthComposition investment={investment} to={to} />} />
      <Indicator title="Total investido" amount={invested.toString()}
        caption={`${portfolio.incomplete ? "Parcial · " : ""}Carteira e reserva${selected ? " na conta selecionada" : ""}`} />
      <Indicator title="Saldo em bancos" amount={investment.bankCashMinor} caption="Conta corrente e poupança" />
    </div>
    <InvestmentSummaryCards investment={investment} accounts={accounts} selected={selected}
      categories={references.categories} csrf={writeToken} refreshReport={refreshReport} />
    {history ? <InvestmentLots tab={tab} setTab={setTab} key={selected?.accountId ?? "all"} accounts={selected ? [selected] : accounts}
      references={references} csrf={writeToken} reloadToken={reloadToken} refreshReport={refreshReport} from={from} to={to}
      movements={<InvestmentCashSummary embedded scope={selected ?? investment.consolidated} bankCashMinor={selected ? undefined : investment.bankCashMinor} to={to} />}
      history={<>
        {!selected && accounts.length > 1 && <NativeSelect className="mb-4 max-w-full" aria-label="Conta do histórico" value={history.accountId} onChange={e => setHistoryId(e.target.value)}>
          {accounts.map(account => <option key={account.accountId} value={account.accountId}>{account.name}</option>)}
        </NativeSelect>}
        {history.lastOperationOn && <p className="mb-3 text-muted-foreground">Última avaliação em {formatDate(history.referenceOn)} · Última operação em {formatDate(history.lastOperationOn)}</p>}
        <InvestmentPositions key={history.accountId} account={history} refreshReport={refreshReport} csrf={writeToken} reloadToken={reloadToken} />
      </>} /> : <p className="text-muted-foreground">Para começar, escolha Cadastrar conta em Outras operações.</p>}
  </div>;
}
