"use client";

import { useState, type ReactNode } from "react";
import { ArrowRightIcon } from "lucide-react";
import Link from "next/link";
import { investmentCategorySchema, type InvestmentScope, type InvestmentSummary } from "@finance/contracts";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldLabel } from "@/components/ui/field";
import { NativeSelect } from "@/components/ui/native-select";
import { Skeleton } from "@/components/ui/skeleton";
import { formatCurrencyMinor, formatDate } from "./finance-format";
import { EmergencyReserve } from "./emergency-reserve";
import { InvestmentLots } from "./investment-lots";
import { InvestmentPositions } from "./investment-positions";
import { investmentCategoryLabels } from "./investment-categories";
import type { References } from "./workspace-types";

const colors = ["var(--chart-income)", "var(--chart-2)", "var(--chart-3)", "var(--chart-4)"];
const percentFormat = new Intl.NumberFormat("pt-BR", { style: "percent", maximumFractionDigits: 1 });

const brl = (minor: string | bigint) => formatCurrencyMinor(String(minor), "BRL");

function proportion(amount: bigint, total: bigint) {
  const tenths = (amount * 1000n + total / 2n) / total;
  return {
    label: amount > 0n && tenths === 0n ? "<0,1%" : percentFormat.format(Number(tenths) / 1000),
    width: Number((amount * 100000n + total / 2n) / total) / 1000,
  };
}

export function WealthComposition({ investment, to, linked }: { investment: InvestmentSummary; to: string; linked?: boolean }) {
  const { portfolio, checkingCashMinor, knownFinancialWealthMinor } = investment;
  const parts = [
    { label: "Carteira estratégica", amount: BigInt(portfolio.strategic.amountMinor), fill: colors[0] },
    { label: "Reserva de emergência", amount: BigInt(portfolio.reserve.amountMinor), fill: colors[1] },
    ...(checkingCashMinor === undefined ? [] : [{ label: "Conta corrente", amount: BigInt(checkingCashMinor), fill: colors[2] }]),
  ];
  const total = parts.reduce((sum, part) => sum + part.amount, 0n);
  const showShares = total > 0n && parts.every(part => part.amount >= 0n);
  const other = BigInt(knownFinancialWealthMinor) - total;
  return <Card className="min-w-0 gap-3">
    <CardHeader className="flex flex-wrap items-center justify-between gap-x-3">
      <CardTitle><h2>{checkingCashMinor === undefined ? "Total aplicado" : "Investimentos e conta corrente"}</h2></CardTitle>
      {linked ? <Link href="/investments" className="inline-flex min-h-11 items-center gap-1 font-medium text-primary hover:underline">
        Ver investimentos<ArrowRightIcon aria-hidden="true" className="size-4" />
      </Link> : <time className="text-muted-foreground" dateTime={to}>{formatDate(to)}</time>}
    </CardHeader>
    <CardContent className="@container grid min-w-0 gap-3 tabular-nums [overflow-wrap:anywhere]">
      <div className="flex flex-wrap items-baseline gap-x-3">
        <strong className="text-2xl font-semibold tracking-tight">{brl(total)}</strong>
        {portfolio.incomplete && <span className="text-muted-foreground">Total parcial</span>}
      </div>
      {showShares && <div aria-hidden="true" className="flex h-3 overflow-hidden rounded-sm">
        {parts.map(({ label, amount, fill }) => <span key={label} style={{ background: fill, flexGrow: proportion(amount, total).width }} />)}
      </div>}
      <dl className="divide-y">
        {parts.map(({ label, amount, fill }) => <div key={label} className="grid items-baseline gap-x-3 gap-y-1 py-2 @sm:flex @sm:flex-wrap @sm:justify-between">
          <dt className="flex items-center gap-2"><span aria-hidden="true" className="size-2.5 shrink-0 rounded-sm" style={{ background: fill }} />{label}</dt>
          <dd className="flex flex-wrap justify-between gap-x-3 font-medium @sm:ml-auto">
            {brl(amount)}{showShares && <span className="w-14 text-right text-muted-foreground">{proportion(amount, total).label}</span>}
          </dd>
        </div>)}
      </dl>
      <div className="grid gap-2 border-t pt-3">
        {other !== 0n && <div className="flex flex-wrap justify-between gap-x-2 text-muted-foreground">
          <span>Demais saldos líquidos</span><span>{brl(other)}</span>
        </div>}
        <div className="flex flex-wrap justify-between gap-x-2 font-medium">
          <span>{portfolio.incomplete ? "Patrimônio conhecido" : "Patrimônio financeiro"}</span><span>{brl(knownFinancialWealthMinor)}</span>
        </div>
      </div>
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
  return <Card className="min-w-0 gap-3">
    <CardHeader className="flex flex-wrap items-center justify-between gap-2">
      <CardTitle><h2>{control ? "Distribuição por classe" : purpose === "strategic" ? "Carteira estratégica" : "Reserva de emergência"}</h2></CardTitle>
      {control}
    </CardHeader>
    <CardContent className="grid gap-3 tabular-nums [overflow-wrap:anywhere]">
      {total === 0n ? <p className="text-muted-foreground">{showGain ? "Sem saldo aplicado no momento." : "Nenhum valor aplicado foi informado para esta finalidade."}</p> : <>
        <div className="flex flex-wrap items-baseline justify-between gap-x-2">
          <strong className="text-xl font-semibold">{brl(total)}</strong>
          {referenceOn && <time className="text-muted-foreground" dateTime={referenceOn}>{formatDate(referenceOn)}</time>}
          {incomplete && <span className="text-muted-foreground">Parcial<span className="sr-only">, apenas as classes informadas</span></span>}
        </div>
        <ul className="grid gap-3" aria-label="Alocação por classe">
          {rows.map(({ label, fill, amount }) => {
            const share = proportion(amount, total);
            return <li key={label} className="grid gap-1.5">
              <div className="flex flex-wrap justify-between gap-x-2">
                <span>{label}</span>
                <span className="flex flex-wrap justify-between gap-x-3 font-medium @sm:ml-auto">
                  {brl(amount)}<span className="w-14 text-right text-muted-foreground">{share.label}</span>
                </span>
              </div>
              <div aria-hidden="true" className="h-1.5 overflow-hidden rounded-sm bg-muted">
                <div className="h-full rounded-sm" style={{ background: fill, width: `${share.width}%` }} />
              </div>
            </li>;
          })}
        </ul>
      </>}
      {showGain && <p className="flex flex-wrap justify-between gap-2 border-t pt-3">Rendimento acumulado <span>{brl(gainMinor)}</span></p>}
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

export function InvestmentCashSummary({ scope, bankCashMinor, to }: { scope: InvestmentScope; bankCashMinor?: string; to: string }) {
  const { activity } = scope;
  const metrics = [
    ...(bankCashMinor === undefined ? [] : [{ label: "Corrente e poupança", amount: bankCashMinor }]),
    { label: "Caixa pelos lançamentos", amount: scope.cashMinor },
    { label: "Transferido para corretoras", amount: scope.contributionMinor, count: scope.contributionCount },
    { label: "Transferido para o banco", amount: scope.cashReturnMinor, count: scope.cashReturnCount },
  ];
  return <Card className="min-w-0 gap-3">
    <CardHeader><CardTitle><h2>Caixa e movimentações</h2></CardTitle>
      <CardDescription>Saldos em <time dateTime={to}>{formatDate(to)}</time> · Transferências do período</CardDescription>
    </CardHeader>
    <CardContent>
      <InvestmentMetrics metrics={metrics} />
      <div className="mt-4 grid gap-2 border-t pt-4">
        <h3 className="text-sm font-medium">Investimentos no período</h3>
        {activity ? <>
          <InvestmentMetrics metrics={[
            { label: "Aportes em ativos", amount: activity.purchasesMinor },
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

export function InvestmentOverview({ investment, references, to, loading, createDisabled, onCreate, onTransfer, refreshReport, csrf, reloadToken }: {
  references: Pick<References, "accounts" | "institutions" | "categories">;
  investment?: InvestmentSummary; to: string; loading: boolean; createDisabled: boolean; onCreate: () => void; onTransfer: () => void; refreshReport: () => void; csrf: string; reloadToken: number;
}) {
  const [purpose, setPurpose] = useState<"strategic" | "reserve">("strategic");
  const [accountId, setAccountId] = useState("");
  if (loading && !investment) return <Skeleton className="h-40 w-full" aria-label="Carregando investimentos" />;
  const accounts = investment ? investmentAccounts(investment, references) : [];
  const selected = accounts.find(account => account.accountId === accountId);
  const scope = selected ?? investment?.consolidated;
  const portfolio = (selected ?? investment)?.portfolio;

  const historyAccount = selected ?? (accounts.length === 1 ? accounts[0] : undefined);

  return <div className="@container grid min-w-0 gap-4 pb-6">
    {investment && <div className="grid min-w-0 gap-4 @4xl:grid-cols-[1.15fr_1fr]">
      <WealthComposition investment={investment} to={to} />
      <EmergencyReserve selectedId={selected?.accountId} investment={investment} accounts={accounts} refreshReport={refreshReport}
        categories={references.categories} csrf={createDisabled ? undefined : csrf} />
    </div>}
    <div className="flex flex-wrap items-end gap-2">
      {accounts.length > 0 && <Field className="min-w-0 w-full sm:w-80">
        <FieldLabel htmlFor="investment-account">Conta de investimento</FieldLabel>
        <NativeSelect id="investment-account" className="w-full" value={selected?.accountId ?? ""} onChange={event => setAccountId(event.target.value)}>
          <option value="">Todas as contas</option>
          {accounts.map(account => <option key={account.accountId} value={account.accountId}>{account.name}</option>)}
        </NativeSelect>
      </Field>}
      <Button type="button" disabled={createDisabled} onClick={onCreate}>Cadastrar conta</Button>
      {accounts.length > 0 && <Button type="button" variant="outline" disabled={createDisabled} onClick={onTransfer}>Transferir entre contas</Button>}
    </div>
    <div className="grid min-w-0 gap-4 @4xl:grid-cols-2">
      <InvestmentAllocationCard purpose={purpose} incomplete={portfolio?.incomplete} allocation={portfolio?.[purpose].byCategory}
        referenceOn={selected?.referenceOn} gainMinor={portfolio?.[purpose].gainMinor}
        control={accounts.length > 0 && <NativeSelect aria-label="Finalidade da distribuição" className="max-w-full" value={purpose}
          onChange={event => setPurpose(event.target.value === "reserve" ? "reserve" : "strategic")}>
          <option value="strategic">Carteira estratégica</option>
          <option value="reserve">Reserva de emergência</option>
        </NativeSelect>} />
      {accounts.length > 0 && scope && <InvestmentCashSummary scope={scope} bankCashMinor={selected ? undefined : investment?.bankCashMinor} to={to} />}
    </div>
    {historyAccount?.lastOperationOn && <p className="text-sm text-muted-foreground">
      {historyAccount.name} · Última avaliação em {formatDate(historyAccount.referenceOn)} · Última operação em {formatDate(historyAccount.lastOperationOn)}
    </p>}
    {historyAccount && <InvestmentLots key={"lots-" + historyAccount.accountId} accountId={historyAccount.accountId} references={references}
      csrf={createDisabled ? undefined : csrf} reloadToken={reloadToken} refreshReport={refreshReport} />}
    {historyAccount
      ? <InvestmentPositions key={historyAccount.accountId} account={historyAccount} refreshReport={refreshReport} csrf={createDisabled ? undefined : csrf} reloadToken={reloadToken} />
      : null}
  </div>;
}
