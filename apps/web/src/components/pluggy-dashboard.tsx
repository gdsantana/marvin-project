import type { PluggySnapshot, PluggySnapshotAccount, PluggySnapshotTransaction } from "@finance/contracts";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Empty, EmptyDescription } from "@/components/ui/empty";
import { formatCurrencyMinor, formatDate } from "./finance-format";
import { ListSkeleton } from "./workspace-skeleton";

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

  let income = 0n;
  let expenses = 0n;
  for (const account of accounts) {
    if (account.coverage === "unavailable") continue;
    for (const movement of account.transactions) {
      if (movement.status !== "posted") continue;
      const amount = BigInt(movement.amountMinor);
      if (movement.kind === "income" && amount > 0n) income += amount;
      if ((movement.kind === "expense" || movement.kind === "credit_purchase") && amount < 0n) expenses -= amount;
    }
  }

  return <div className="grid min-w-0 gap-3 sm:gap-4" aria-busy={loading}>
    <Card>
      <CardHeader>
        <CardTitle><h2>Extrato Pluggy</h2></CardTitle>
        <CardDescription>
          <time dateTime={from}>{formatDate(from)}</time> a <time dateTime={to}>{formatDate(to)}</time>
          {current && <> · {coverageLabels[current.coverage]}</>}
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-3">
        {expired.length > 0 && <Alert variant="destructive">
          <AlertDescription className="break-words">
            {expired.map(connection => connection.name).join(", ")} · Autorização expirada. Renove a autorização no Meu Pluggy.
          </AlertDescription>
        </Alert>}
        {(current?.coverage === "partial" || current?.coverage === "unknown") && <Alert>
          <AlertDescription>O extrato pode estar incompleto neste período.</AlertDescription>
        </Alert>}
        {(error || stale) && <Alert variant={error ? "destructive" : "default"}>
          <AlertDescription>{current && accounts.length > 0
            ? <>Dados desatualizados. Consulta de <time dateTime={current.generatedAt}>{dateAndTime.format(new Date(current.generatedAt))}</time>.</>
            : "Não foi possível carregar o extrato da Pluggy. Tente novamente."}</AlertDescription>
        </Alert>}
        {(income > 0n || expenses > 0n) && <dl className="grid gap-3 sm:grid-cols-2">
          {income > 0n && <div className="min-w-0">
            <dt className="text-sm text-muted-foreground">Receitas identificadas</dt>
            <dd className="break-words font-mono text-lg tabular-nums text-primary">{formatCurrencyMinor(income.toString(), "BRL")}</dd>
          </div>}
          {expenses > 0n && <div className="min-w-0">
            <dt className="text-sm text-muted-foreground">Despesas identificadas</dt>
            <dd className="break-words font-mono text-lg tabular-nums text-destructive">{formatCurrencyMinor(expenses.toString(), "BRL")}</dd>
          </div>}
        </dl>}
        {loading && !current ? <ListSkeleton rows={3} rowClassName="min-h-12" /> : !error && accounts.length === 0 && <Empty>
          <EmptyDescription>{!current || current.coverage === "unavailable" || expired.length
            ? "Dados da Pluggy indisponíveis para o período selecionado."
            : current.coverage !== "complete"
              ? "Não há contas com dados disponíveis neste período."
              : "Nenhuma conta disponível na Pluggy."}</EmptyDescription>
        </Empty>}
        {(error || stale || current?.coverage === "unavailable") && onRetry && <Button type="button" variant="outline"
          className="justify-self-start" disabled={loading} onClick={onRetry}>Tentar novamente</Button>}
      </CardContent>
    </Card>

    {accounts.map(account => <PluggyAccountCard key={`${account.connectionId}:${account.externalAccountId}`} account={account} />)}
  </div>;
}

function PluggyAccountCard({ account }: { account: PluggySnapshotAccount }) {
  const available = account.coverage !== "unavailable";
  const card = account.type === "credit_card";

  return <Card className="min-w-0">
    <CardHeader className="gap-1 border-b border-border">
      <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <CardTitle><h3 className="break-words">{account.name}</h3></CardTitle>
        <p className="min-w-0 break-words font-mono tabular-nums">{available && account.balanceMinor !== null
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

function PluggyMovementRow({ transaction, currency }: { transaction: PluggySnapshotTransaction; currency: "BRL" }) {
  const date = transaction.bookedOn ?? transaction.occurredOn;

  return <li className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-2.5">
    <div className="min-w-0 flex-[1_1_12rem]">
      <p className="break-words text-sm font-medium">{transaction.description}</p>
      <p className="mt-0.5 text-sm text-muted-foreground">
        {date ? <time dateTime={date}>{formatDate(date)}</time> : "Sem data"}
        {" · "}{movementLabels[transaction.kind]}
        {transaction.status === "pending" && " · Pendente"}
        {transaction.status === "unknown" && " · Situação não informada"}
      </p>
    </div>
    <span className="min-w-0 break-words font-mono text-sm tabular-nums">{formatCurrencyMinor(transaction.amountMinor, currency)}</span>
  </li>;
}
