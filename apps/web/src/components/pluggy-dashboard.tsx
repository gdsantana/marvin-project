import { ChevronDownIcon } from "lucide-react";
import type { PluggySnapshot, PluggySnapshotAccount, PluggySnapshotTransaction } from "@finance/contracts";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Empty, EmptyDescription } from "@/components/ui/empty";
import { DashboardCharts, DashboardSummary } from "./dashboard-overview";
import { formatCurrencyMinor, formatDate } from "./finance-format";

export type PluggyDashboardProps = {
  from: string;
  to: string;
  snapshot: PluggySnapshot | null;
  loading?: boolean;
  error?: boolean;
  stale?: boolean;
  onRetry?: () => void;
};

const dateAndTime = new Intl.DateTimeFormat("pt-BR", {
  timeZone: "America/Sao_Paulo", dateStyle: "short", timeStyle: "short",
});

const coverageLabels: Record<PluggySnapshot["coverage"], string> = {
  complete: "Cobertura completa",
  partial: "Cobertura parcial",
  unknown: "Cobertura não confirmada",
  unavailable: "Dados indisponíveis",
};

const movementLabels: Record<PluggySnapshotTransaction["kind"], string> = {
  income: "Receita",
  expense: "Despesa",
  credit_purchase: "Compra no crédito",
  installment: "Parcela",
  transfer: "Transferência",
  statement_payment: "Pagamento de fatura",
  refund: "Estorno",
  unknown: "Sem classificação",
};

export function PluggyDashboard({ from, to, snapshot, loading = false, error = false, stale = false, onRetry }: PluggyDashboardProps) {
  const current = snapshot?.source === "pluggy" && snapshot.from === from && snapshot.to === to ? snapshot : null;
  const expired = current?.connections.filter(connection => connection.status === "expired") ?? [];
  const accounts = current?.coverage === "unavailable"
    ? []
    : current?.accounts.filter(account => !expired.some(connection => connection.id === account.connectionId)) ?? [];

  const loadingOverview = loading && !current;
  const values = (amount: string | null | undefined): [string, string][] => amount == null ? [] : [["BRL", amount]];
  const available = accounts.filter(account => account.coverage !== "unavailable");
  const overview = available.length > 0 ? current?.overview : undefined;
  const recent = available.flatMap(account => account.transactions.map(transaction => ({ account, transaction })))
    .sort((a, b) => movementDay(b.transaction).localeCompare(movementDay(a.transaction))).slice(0, 5);
  const unavailable = Boolean(error && !current || current?.coverage === "unavailable");

  return <div className="grid min-w-0 gap-3 pb-6 sm:gap-4" aria-busy={loading}>
    <DashboardSummary balances={values(overview?.balanceMinor)} incomes={values(overview?.incomeMinor)}
      expenses={values(overview?.expenseMinor)} results={values(overview?.resultMinor)}
      loading={loadingOverview} reportError={unavailable} balanceLabel="Saldo informado"
      balanceCaption="Na última coleta"
      periodStatus={current ? coverageLabels[current.coverage] : undefined}
      description={<><time dateTime={from}>{formatDate(from)}</time> a <time dateTime={to}>{formatDate(to)}</time></>} />

    <div className="empty:hidden grid gap-3">
      {expired.length > 0 && <Alert variant="destructive">
        <AlertDescription className="break-words">
          {expired.map(connection => connection.name).join(", ")} · Autorização expirada. Reautorize o banco no Pluggy Passport.
        </AlertDescription>
      </Alert>}
      {current?.connections.some(connection => connection.status === "unauthorized") && <Alert variant="destructive">
        <AlertDescription>O Client Secret da Pluggy é inválido ou expirou. Gere outro no Pluggy Passport e atualize em Configurações.</AlertDescription>
      </Alert>}
      {current?.connections.some(connection => connection.status === "unverified") && <Alert variant="destructive">
        <AlertDescription>A Pluggy não confirmou que uma das conexões é de um banco real. Confira em Configurações.</AlertDescription>
      </Alert>}
      {(current?.coverage === "partial" || current?.coverage === "unknown") && <Alert>
        <AlertDescription>O extrato pode estar incompleto neste período.</AlertDescription>
      </Alert>}
      {(error || stale) && <Alert variant={error ? "destructive" : "default"}>
        <AlertDescription>{current && accounts.length > 0
          ? <>Dados desatualizados. Consulta de <time dateTime={current.generatedAt}>{dateAndTime.format(new Date(current.generatedAt))}</time>.</>
          : "Não foi possível carregar o extrato da Pluggy. Tente novamente."}</AlertDescription>
      </Alert>}
      {!loading && !error && accounts.length === 0 && <Empty>
        <EmptyDescription>{!current || current.coverage === "unavailable" || expired.length
          ? "Dados da Pluggy indisponíveis para o período selecionado."
          : current.coverage !== "complete"
            ? "Não há contas com dados disponíveis neste período."
            : "Nenhuma conta disponível na Pluggy."}</EmptyDescription>
      </Empty>}
      {(error || stale || current?.coverage === "unavailable") && onRetry && <Button type="button" variant="outline"
        className="justify-self-start" disabled={loading} onClick={onRetry}>Tentar novamente</Button>}
    </div>

    <DashboardCharts seriesTitle="Evolução diária" daily
      series={overview?.daily.map(point => ({
        from: point.day, to: point.day, incomeMinorByCurrency: { BRL: point.incomeMinor },
        expenseMinorByCurrency: { BRL: point.expenseMinor },
      })) ?? []}
      categories={overview?.categories.map(category => ({
        currency: "BRL", categoryId: null, categoryName: category.name, expenseMinor: category.expenseMinor,
      })) ?? []}
      analyticsLoading={loadingOverview} analyticsUnavailable={unavailable} />

    {available.length > 0 && <div className="grid gap-3 sm:gap-4 lg:grid-cols-[minmax(0,1.65fr)_minmax(0,1fr)]">
      <Card>
        <CardHeader><CardTitle><h2>Últimas movimentações</h2></CardTitle></CardHeader>
        <CardContent>
          {recent.length > 0 ? <ul className="divide-y divide-border">
            {recent.map(({ account, transaction }) => <PluggyMovementRow key={`${account.connectionId}:${account.externalAccountId}:${transaction.id}`}
              transaction={transaction} currency={account.currency} accountName={account.name} />)}
          </ul> : <p className="text-sm text-muted-foreground">Nenhuma movimentação disponível neste período.</p>}
        </CardContent>
      </Card>
      <Card>
        <CardHeader><CardTitle><h2>Saldos informados</h2></CardTitle></CardHeader>
        <CardContent>
          <ul className="divide-y divide-border">{available.map(account =>
            <li key={`${account.connectionId}:${account.externalAccountId}`} className="flex min-w-0 items-baseline justify-between gap-3 py-3">
              <span className="min-w-0 break-words text-sm font-medium">{account.name}</span>
              <span className="max-w-[48%] break-words text-right text-xs tabular-nums">{account.balanceMinor === null
                ? "Saldo indisponível" : formatCurrencyMinor(account.balanceMinor, account.currency)}</span>
            </li>)}</ul>
        </CardContent>
      </Card>
    </div>}

    {accounts.length > 0 && <details className="group min-w-0 rounded-xl border border-border">
      <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-3 px-4 text-sm font-medium focus-visible:outline-2 focus-visible:outline-ring [&::-webkit-details-marker]:hidden">
        Extrato Pluggy
        <ChevronDownIcon aria-hidden="true" className="size-4 group-open:rotate-180" />
      </summary>
      <div className="grid gap-3 border-t border-border p-3 sm:gap-4 sm:p-4">
        {accounts.map(account => <PluggyAccountCard key={`${account.connectionId}:${account.externalAccountId}`} account={account} />)}
      </div>
    </details>}
  </div>;
}

function PluggyAccountCard({ account }: { account: PluggySnapshotAccount }) {
  const available = account.coverage !== "unavailable";
  const card = account.type === "credit_card";

  return <Card className="min-w-0">
    <CardHeader className="gap-1 border-b border-border">
      <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <CardTitle><h3 className="break-words">{account.name}</h3></CardTitle>
        <p className="min-w-0 break-words tabular-nums">{available && account.balanceMinor !== null
          ? <><span className="sr-only">{card ? "Saldo do cartão" : "Saldo da conta"} </span>{formatCurrencyMinor(account.balanceMinor, account.currency)}</>
          : <span className="font-sans text-muted-foreground">Saldo indisponível</span>}</p>
      </div>
      <CardDescription>
        {card ? "Cartão" : "Conta"}
        {account.collectedAt && <> · Coleta em <time dateTime={account.collectedAt}>{dateAndTime.format(new Date(account.collectedAt))}</time></>}
        {account.coverage !== "complete" && <> · {coverageLabels[account.coverage]}</>}
      </CardDescription>
    </CardHeader>
    <CardContent>
      {available && account.transactions.length > 0
        ? <ul className="divide-y divide-border" aria-label={`Movimentações de ${account.name}`}>
          {account.transactions.map(transaction => <PluggyMovementRow key={transaction.id} transaction={transaction} currency={account.currency} />)}
        </ul>
        : <p className="py-2 text-sm text-muted-foreground">{account.coverage === "complete"
          ? "Nenhuma movimentação no período."
          : "Nenhuma movimentação disponível neste período."}</p>}
    </CardContent>
  </Card>;
}

function movementDay(transaction: PluggySnapshotTransaction) {
  return transaction.bookedOn ?? transaction.occurredOn ?? "";
}

function PluggyMovementRow({ transaction, currency, accountName }: { transaction: PluggySnapshotTransaction; currency: "BRL"; accountName?: string }) {
  const date = transaction.bookedOn ?? transaction.occurredOn;

  return <li className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-2.5">
    <div className="min-w-0 flex-[1_1_12rem]">
      <p className="break-words text-sm font-medium">{transaction.description}</p>
      <p className="mt-0.5 text-sm text-muted-foreground">
        {date ? <time dateTime={date}>{formatDate(date)}</time> : "Sem data"}
        {accountName && ` · ${accountName}`}
        {" · "}{transaction.category ?? movementLabels[transaction.kind]}
        {transaction.status === "open_bill" && " · Fatura aberta"}
        {transaction.status === "pending" && " · Pendente"}
        {transaction.status === "unknown" && " · Situação não informada"}
      </p>
    </div>
    <span className="min-w-0 break-words text-sm tabular-nums">{formatCurrencyMinor(transaction.amountMinor, currency)}</span>
  </li>;
}
