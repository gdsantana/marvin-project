"use client";

import { useState } from "react";
import { ArrowRightIcon } from "lucide-react";
import Link from "next/link";
import { investmentCategorySchema, type InvestmentScope, type InvestmentSummary } from "@finance/contracts";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldLabel } from "@/components/ui/field";
import { NativeSelect } from "@/components/ui/native-select";
import { Skeleton } from "@/components/ui/skeleton";
import { chartTextOpacity, useChartHighlight } from "./chart-highlight";
import { ExpenseDonutChart } from "./finance-charts";
import { formatCurrencyMinor, formatDate } from "./finance-format";
import { EmergencyReserve } from "./emergency-reserve";
import { InvestmentLots } from "./investment-lots";
import { InvestmentPositions } from "./investment-positions";
import { investmentCategoryLabels } from "./investment-categories";
import type { References } from "./workspace-types";

const colors = ["var(--chart-income)", "var(--chart-2)", "var(--chart-3)", "#b9a5f6"];
const percentFormat = new Intl.NumberFormat("pt-BR", { style: "percent", maximumFractionDigits: 1 });

export function InvestmentAllocationCard({ allocation, incomplete = false, linked = false, purpose = "strategic", referenceOn }: {
  incomplete?: boolean; allocation?: InvestmentScope["openingByCategory"]; linked?: boolean; purpose?: "strategic" | "reserve"; referenceOn?: string;
}) {
  const highlight = useChartHighlight();
  const rows = investmentCategorySchema.options.flatMap((category, index) => {
    const amountMinor = allocation?.[category];
    return amountMinor === undefined ? [] : [{ label: investmentCategoryLabels[category], amountMinor, fill: colors[index]! }];
  });
  const total = rows.reduce((sum, row) => sum + BigInt(row.amountMinor), 0n);

  return <Card className="gap-2">
    <CardHeader className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
      <div className="grid gap-1">
        <CardTitle><h2>{purpose === "strategic" ? "Carteira estratégica" : "Reserva de emergência"} · Distribuição</h2></CardTitle>
        {rows.length > 0 && <CardDescription>{referenceOn
          ? <>Última avaliação em <time dateTime={referenceOn}>{formatDate(referenceOn)}</time>.</>
          : "Última posição conhecida de cada conta até o fim do período."}</CardDescription>}
      </div>
      {linked && <Link href="/investments" className="inline-flex min-h-11 w-fit items-center gap-1 text-sm font-medium text-primary underline-offset-4 hover:underline">
        Ver investimentos<ArrowRightIcon aria-hidden="true" className="size-3.5" />
      </Link>}
    </CardHeader>
    <CardContent className="@container">
      {incomplete && purpose === "strategic" && total > 0n && <p className="mb-2 text-sm text-muted-foreground">A distribuição considera apenas as classes informadas.</p>}
      {total === 0n ? <p className="text-sm text-muted-foreground">Nenhum valor aplicado foi informado para esta finalidade.</p> :
        <div className="grid items-center gap-2 @md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] @md:gap-5">
          <ExpenseDonutChart highlight={highlight} rows={rows} currency="BRL" groupLabel="classe" totalLabel={incomplete && purpose === "strategic" ? "Total informado" : "Total aplicado"} ariaLabel="Distribuição do valor aplicado para esta finalidade" formatAmount={formatCurrencyMinor} compact={linked} expanded={!linked} />
          <ul className="divide-y divide-border @md:border-l @md:border-border @md:pl-5" aria-label="Alocação por classe">
            {rows.map(({ label, fill, amountMinor }, index) => {
              const share = percentFormat.format(Number((BigInt(amountMinor) * 1000n + total / 2n) / total) / 1000);
              return <li key={label} className={`flex flex-wrap items-center justify-between gap-x-3 gap-y-1 py-2.5 text-sm ${chartTextOpacity(highlight.isDimmed(index))}`}>
                <span className="flex min-w-0 items-center gap-2.5">
                  <span aria-hidden="true" className="size-2.5 shrink-0 rounded-[3px]" style={{ background: fill }} />
                  {label}
                </span>
                <span className="ml-auto flex flex-wrap justify-end gap-x-2 text-right font-mono tabular-nums [overflow-wrap:anywhere]">
                  <span>{formatCurrencyMinor(amountMinor, "BRL")}</span>
                  <span className="text-muted-foreground">{share}</span>
                </span>
              </li>;
            })}
          </ul>
        </div>}
    </CardContent>
  </Card>;
}

function InvestmentMetrics({ metrics }: { metrics: { label: string; amount: string; count?: number }[] }) {
  return <dl className="grid grid-cols-2 gap-x-3 gap-y-2 lg:grid-cols-4">
    {metrics.map(({ label, amount, count }) => <div key={label} className="min-w-0">
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd className="font-mono text-sm font-medium tabular-nums [overflow-wrap:anywhere]">{formatCurrencyMinor(amount, "BRL")}</dd>
      {count !== undefined && <dd className="text-xs text-muted-foreground">{count} {count === 1 ? "transferência" : "transferências"}</dd>}
    </div>)}
  </dl>;
}

export function InvestmentCashSummary({ scope, bankCashMinor, to }: { scope: InvestmentScope; bankCashMinor?: string; to: string }) {
  const { activity } = scope;
  const metrics = [
    ...(bankCashMinor === undefined ? [] : [{ label: "Saldo bancário", amount: bankCashMinor }]),
    { label: "Caixa pelos lançamentos", amount: scope.cashMinor },
    { label: "Transferido para corretoras", amount: scope.contributionMinor, count: scope.contributionCount },
    { label: "Transferido para o banco", amount: scope.cashReturnMinor, count: scope.cashReturnCount },
  ];
  return <Card size="sm" className="gap-2">
    <CardHeader><CardTitle><h2>Caixa e movimentações</h2></CardTitle>
      <CardDescription>Saldos em <time dateTime={to}>{formatDate(to)}</time> e transferências do período.</CardDescription>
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
        </> : <p className="text-sm text-muted-foreground">Sem operações de ativos registradas neste período. Registre as compras para acompanhar os aportes.</p>}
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

  return <div className="grid gap-4 pb-6">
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
    {investment && <EmergencyReserve selectedId={selected?.accountId} investment={investment} accounts={accounts} refreshReport={refreshReport} categories={references.categories} csrf={createDisabled ? undefined : csrf} />}
    {accounts.length > 0 && <Field className="sm:w-72">
      <FieldLabel htmlFor="purpose">Filtrar distribuição por finalidade</FieldLabel>
      <NativeSelect id="purpose" value={purpose} onChange={event => setPurpose(event.target.value === "reserve" ? "reserve" : "strategic")}>
        <option value="strategic">Investimento estratégico</option>
        <option value="reserve">Reserva de emergência</option>
      </NativeSelect>
    </Field>}
    <InvestmentAllocationCard key={accountId + purpose} purpose={purpose} incomplete={portfolio?.incomplete} allocation={portfolio?.[purpose].byCategory} referenceOn={selected?.referenceOn} />
    {historyAccount?.lastOperationOn && <p className="text-sm text-muted-foreground">
      {historyAccount.name} · Última avaliação em {formatDate(historyAccount.referenceOn)} · Última operação em {formatDate(historyAccount.lastOperationOn)}
    </p>}
    {historyAccount && <InvestmentLots key={"lots-" + historyAccount.accountId} accountId={historyAccount.accountId} references={references}
      csrf={createDisabled ? undefined : csrf} reloadToken={reloadToken} refreshReport={refreshReport} />}
    {historyAccount
      ? <InvestmentPositions key={historyAccount.accountId} account={historyAccount} refreshReport={refreshReport} csrf={createDisabled ? undefined : csrf} reloadToken={reloadToken} />
      : accounts.length > 0 && <p className="text-sm text-muted-foreground">Selecione uma corretora para registrar ou consultar posições da carteira.</p>}
    {accounts.length > 0 && scope && <InvestmentCashSummary scope={scope} bankCashMinor={selected ? undefined : investment?.bankCashMinor} to={to} />}
  </div>;
}
