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
import { InvestmentPositions } from "./investment-positions";
import { investmentCategoryLabels } from "./investment-categories";
import type { References } from "./workspace-types";

const colors = ["var(--chart-income)", "var(--chart-2)", "var(--chart-3)", "#b9a5f6"];
const percentFormat = new Intl.NumberFormat("pt-BR", { style: "percent", maximumFractionDigits: 1 });

export function InvestmentAllocationCard({ opening, linked = false, openingDate }: {
  opening?: InvestmentScope["openingByCategory"]; linked?: boolean; openingDate?: string;
}) {
  const highlight = useChartHighlight();
  const rows = investmentCategorySchema.options.flatMap((category, index) => {
    const amountMinor = opening?.[category];
    return amountMinor === undefined ? [] : [{ label: investmentCategoryLabels[category], amountMinor, fill: colors[index]! }];
  });
  const total = rows.reduce((sum, row) => sum + BigInt(row.amountMinor), 0n);

  return <Card className="gap-2">
    <CardHeader className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
      <div className="grid gap-1">
        <CardTitle><h2>Distribuição da carteira na abertura</h2></CardTitle>
        {rows.length > 0 && <CardDescription>{openingDate
          ? <>Posições informadas em <time dateTime={openingDate}>{formatDate(openingDate)}</time>.</>
          : "Cada posição usa a data de abertura da conta correspondente."}</CardDescription>}
      </div>
      {linked && <Link href="/investments" className="inline-flex min-h-11 w-fit items-center gap-1 text-sm font-medium text-primary underline-offset-4 hover:underline">
        Ver investimentos<ArrowRightIcon aria-hidden="true" className="size-3.5" />
      </Link>}
    </CardHeader>
    <CardContent className="@container">
      {total === 0n ? <p className="text-sm text-muted-foreground">Nenhum valor aplicado foi informado na abertura.</p> :
        <div className="grid items-center gap-2 @md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] @md:gap-5">
          <ExpenseDonutChart highlight={highlight} rows={rows} currency="BRL" groupLabel="classe" totalLabel="Aplicado na abertura" ariaLabel="Distribuição do valor aplicado na abertura" formatAmount={formatCurrencyMinor} compact={linked} expanded={!linked} />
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

export function InvestmentCashSummary({ scope, bankCashMinor, to }: { scope: InvestmentScope; bankCashMinor?: string; to: string }) {
  const metrics = [
    ...(bankCashMinor === undefined ? [] : [{ label: "Saldo bancário", amount: bankCashMinor }]),
    { label: "Caixa pelos lançamentos", amount: scope.cashMinor },
    { label: "Aportes no período", amount: scope.contributionMinor, count: scope.contributionCount },
    { label: "Devoluções de caixa", amount: scope.cashReturnMinor, count: scope.cashReturnCount },
  ];
  return <Card size="sm" className="gap-2">
    <CardHeader><CardTitle><h2>Caixa e movimentações</h2></CardTitle>
      <CardDescription>Saldos em <time dateTime={to}>{formatDate(to)}</time>.</CardDescription>
    </CardHeader>
    <CardContent>
      <dl className="grid grid-cols-2 gap-x-3 gap-y-2 lg:grid-cols-4">
        {metrics.map(({ label, amount, count }) => <div key={label} className="min-w-0">
          <dt className="text-sm text-muted-foreground">{label}</dt>
          <dd className="font-mono text-sm font-medium tabular-nums [overflow-wrap:anywhere]">{formatCurrencyMinor(amount, "BRL")}</dd>
          {count !== undefined && <dd className="text-xs text-muted-foreground">{count} {count === 1 ? "transferência" : "transferências"}</dd>}
        </div>)}
      </dl>
    </CardContent>
  </Card>;
}

export function InvestmentOverview({ investment, references, to, loading, createDisabled, onCreate, onTransfer, csrf, reloadToken }: {
  references: Pick<References, "accounts" | "institutions">;
  investment?: InvestmentSummary; to: string; loading: boolean; createDisabled: boolean; onCreate: () => void; onTransfer: () => void; csrf: string; reloadToken: number;
}) {
  const [accountId, setAccountId] = useState("");
  if (loading && !investment) return <Skeleton className="h-40 w-full" aria-label="Carregando investimentos" />;
  const institutions = new Map(references.institutions.map(item => [item.id, item.name]));
  const brokers = new Map(references.accounts.map(item => [item.id, institutions.get(item.institutionId ?? "")]));
  const accounts = investment?.accounts.map(account => {
    const broker = brokers.get(account.accountId);
    const label = broker ? `${broker} · ${account.name}` : account.name;
    const ambiguous = !broker || investment.accounts.some(other => other.accountId !== account.accountId
      && other.name === account.name && brokers.get(other.accountId) === broker);
    return { ...account, name: ambiguous ? `${label} · ${account.accountId.slice(0, 8)}` : label };
  }) ?? [];
  const selected = accounts.find(account => account.accountId === accountId);
  const scope = selected ?? investment?.consolidated;

  const historyAccount = selected ?? (accounts.length === 1 ? accounts[0] : undefined);

  return <div className="grid gap-4 pb-6">
    <div className="flex flex-wrap items-end gap-2">
      {investment && <Field className="min-w-0 w-full sm:w-80">
        <FieldLabel htmlFor="investment-account">Conta de investimento</FieldLabel>
        <NativeSelect id="investment-account" className="w-full" value={selected?.accountId ?? ""} onChange={event => setAccountId(event.target.value)}>
          <option value="">Todas as contas</option>
          {accounts.map(account => <option key={account.accountId} value={account.accountId}>{account.name}</option>)}
        </NativeSelect>
      </Field>}
      <Button type="button" disabled={createDisabled} onClick={onCreate}>Cadastrar conta</Button>
      {investment && <Button type="button" variant="outline" disabled={createDisabled} onClick={onTransfer}>Transferir entre contas</Button>}
    </div>
    {historyAccount
      ? <InvestmentPositions key={historyAccount.accountId} account={historyAccount} csrf={csrf} reloadToken={reloadToken} />
      : investment && <p className="text-sm text-muted-foreground">Selecione uma corretora para registrar ou consultar posições da carteira.</p>}
    {scope && <InvestmentCashSummary scope={scope} bankCashMinor={selected ? undefined : investment?.bankCashMinor} to={to} />}
    <InvestmentAllocationCard key={selected?.accountId ?? "all"} opening={scope?.openingByCategory} openingDate={selected?.openingDate} />
  </div>;
}
