"use client";

import { ListSkeleton } from "./workspace-skeleton";
import { useListArrival } from "@/hooks/use-list-arrival";
import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronDownIcon, ArrowDownIcon, SearchIcon, SlidersHorizontalIcon, XIcon } from "lucide-react";
import { Popover } from "@base-ui/react/popover";
import { Dialog, DialogClose, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { SegmentedControl } from "./ui/segmented-control";
import { Empty, EmptyDescription } from "@/components/ui/empty";
import { formatCurrencyMinor, formatDate, formatDay } from "@/components/finance-format";
import { useMediaQuery } from "@/hooks/use-media-query";
import type { TransactionOption } from "@/components/workspace-types";

type Filter = "all" | "income" | "expense";
type Props = {
  loading?: boolean;
  /** Category ID, or "none" for allocations without a category. */
  initialCategoryId?: string;
  rows: TransactionOption[];
  newTransactionIds?: string[];
  empty?: string;
  /** The list could not be loaded, so nothing here may read as "no transactions". */
  unavailable?: boolean;
  transactionActions?: {
    correct: (transaction: TransactionOption) => void;
    reverse: (transaction: TransactionOption) => void;
  };
};

const incomeKinds = new Set(["income", "cashback", "refund"]);
const expenseKinds = new Set(["expense"]);

/** Both sides of a transfer carry the same amount, so lists show it once with its direction. */
function transferSides({ kind, entries }: TransactionOption) {
  if (kind !== "transfer" || entries?.length !== 2) return null;
  const from = entries.find(entry => BigInt(entry.amountMinor) < 0n);
  const to = entries.find(entry => BigInt(entry.amountMinor) > 0n);
  return from && to && from.currency === to.currency && BigInt(from.amountMinor) + BigInt(to.amountMinor) === 0n ? { from, to } : null;
}

export function transactionAccounts(row: TransactionOption) {
  const sides = transferSides(row);
  return sides ? `${sides.from.accountName} → ${sides.to.accountName}` : [...new Set(row.entries?.map(entry => entry.accountName))].join(" / ");
}

export function transactionKindLabel(row: TransactionOption) {
  const { kind, investmentFlow } = row;
  if (transferSides(row)?.to.accountType === "credit_card") return "Pagamento de fatura";
  if (investmentFlow === "contribution") return "Transferência para corretora";
  if (investmentFlow === "cash_return") return "Transferência para o banco";
  const labels: Record<string, string> = {
    investment: "Investimento", income: "Receita", expense: "Despesa", transfer: "Transferência", purchase: "Compra parcelada",
    cashback: "Cashback", refund: "Reembolso", adjustment: "Ajuste",
  };
  return labels[kind] ?? "Movimentação";
}

export function transactionAmount(row: TransactionOption) {
  const sides = transferSides(row);
  if (sides) return formatCurrencyMinor(sides.to.amountMinor, sides.to.currency);
  if (row.entries?.length) return row.entries.map(entry => formatCurrencyMinor(entry.amountMinor, entry.currency)).join(" / ");
  return row.allocations?.map(allocation => formatCurrencyMinor(allocation.amountMinor, "BRL")).join(" / ") ?? "";
}

export function transactionTone(row: TransactionOption) {
  return incomeKinds.has(row.kind) ? "text-success" : expenseKinds.has(row.kind) ? "text-foreground" : "text-muted-foreground";
}

export function visibleTransactions(rows: TransactionOption[], showCancelled = false) {
  return showCancelled ? rows : rows.filter(row => !row.reversalOfTransactionId && !row.reversedByTransactionIds?.length);
}

export function filterTransactions(rows: TransactionOption[], { query = "", filter = "all", accountId = "", categoryId = "" }: { query?: string; filter?: Filter; accountId?: string; categoryId?: string }) {
  return rows.filter(row => {
    if (accountId && !row.entries?.some(entry => entry.accountId === accountId)) return false;
    if (categoryId && !row.allocations?.some(item => item.categoryId === (categoryId === "none" ? null : categoryId))) return false;
    if (filter === "income" && !incomeKinds.has(row.kind)) return false;
    if (filter === "expense" && !expenseKinds.has(row.kind)) return false;
    const amounts = (row.entries ?? []).map(entry => `${entry.amountMinor} ${formatCurrencyMinor(entry.amountMinor, entry.currency)}`);
    const text = [row.description, row.counterpartyName, transactionKindLabel(row), ...(row.allocations ?? []).map(item => item.categoryName), ...amounts].filter(Boolean).join(" ").toLocaleLowerCase("pt-BR");
    return text.includes(query.trim().toLocaleLowerCase("pt-BR"));
  }).sort((a, b) => b.occurredOn.localeCompare(a.occurredOn));
}

export const transactionsUnavailableText = "Não foi possível carregar os lançamentos.";

export function TransactionList({ loading = false, initialCategoryId = "", rows, newTransactionIds = [], empty = "Seus lançamentos aparecerão aqui depois de registrados.", unavailable = false, transactionActions }: Props) {
  const listRoot = useListArrival(newTransactionIds);
  // The list is rendered twice (cards and table), so "#transaction-<id>" links resolve to the visible copy.
  useEffect(() => {
    if (loading || !rows.length) return;
    const reveal = () => {
      const id = /^#transaction-([\w-]+)$/.exec(window.location.hash)?.[1];
      const copies = id ? document.querySelectorAll<HTMLElement>(`[data-transaction-id="${id}"]`) : [];
      const row = [...copies].find(copy => copy.offsetParent !== null);
      const details = row?.querySelector("details");
      if (details) details.open = true;
      row?.scrollIntoView({ block: "center" });
    };
    reveal();
    window.addEventListener("hashchange", reveal);
    return () => window.removeEventListener("hashchange", reveal);
  }, [loading, rows.length]);
  const [showCancelled, setShowCancelled] = useState(false);
  const visibleRows = useMemo(() => visibleTransactions(rows, showCancelled), [rows, showCancelled]);
  const [query, setQuery] = useState("");
  const search = useRef<HTMLInputElement>(null);
  const anchored = useMediaQuery("(min-width: 40rem)");
  const [filter, setFilter] = useState<Filter>("all");
  const [accountId, setAccountId] = useState("");
  const [categoryId, setCategoryId] = useState(initialCategoryId);
  const extraFilterCount = Number(Boolean(accountId)) + Number(Boolean(categoryId)) + Number(showCancelled);
  const hasFilters = Boolean(query || filter !== "all" || extraFilterCount);
  function clearFilters() {
    setQuery("");
    setFilter("all");
    setAccountId("");
    setCategoryId("");
    setShowCancelled(false);
  }
  const accounts = [...new Map(rows.flatMap(row => (row.entries ?? []).map(entry => [entry.accountId, entry.accountName] as const))).entries()];
  const categories = [...new Map(rows.flatMap(row => (row.allocations ?? []).filter(item => item.categoryId).map(item => [item.categoryId!, item.categoryName ?? "Sem categoria"] as const))).entries()];
  if (categoryId === "none" || rows.some(row => row.allocations?.some(item => !item.categoryId))) categories.push(["none", "Sem categoria"]);
  const accountName = accountId && accounts.find(([id]) => id === accountId)?.[1];
  const categoryName = categoryId && categories.find(([id]) => id === categoryId)?.[1];
  const filteredRows = useMemo(() => filterTransactions(visibleRows, { query, filter, accountId, categoryId }), [filter, query, visibleRows, accountId, categoryId]);
  const grouped = useMemo(() => {
    const groups = new Map<string, TransactionOption[]>();
    for (const row of filteredRows) groups.set(row.occurredOn, [...(groups.get(row.occurredOn) ?? []), row]);
    return [...groups.entries()];
  }, [filteredRows]);
  const counts = {
    all: visibleRows.length,
    income: visibleRows.filter(row => incomeKinds.has(row.kind)).length,
    expense: visibleRows.filter(row => expenseKinds.has(row.kind)).length,
  };

  const filterButton = <Button type="button" variant={extraFilterCount ? "secondary" : "outline"}>
    <SlidersHorizontalIcon aria-hidden="true" className="size-3.5" /><span className="max-[409px]:sr-only">Filtros</span>{extraFilterCount > 0 && <span className="text-[10px] tabular-nums">{extraFilterCount}</span>}
  </Button>;
  const filterFields = <>
    <label className="grid gap-1 text-sm">Conta
      <NativeSelect aria-label="Filtrar por conta" value={accountId} onChange={event => setAccountId(event.target.value)} className="w-full"><NativeSelectOption value="">Todas as contas</NativeSelectOption>{accounts.map(([id, name]) => <NativeSelectOption key={id} value={id}>{name}</NativeSelectOption>)}</NativeSelect>
    </label>
    <label className="grid gap-1 text-sm">Categoria
      <NativeSelect aria-label="Filtrar por categoria" value={categoryId} onChange={event => setCategoryId(event.target.value)} className="w-full"><NativeSelectOption value="">Todas as categorias</NativeSelectOption>{categories.map(([id, name]) => <NativeSelectOption key={id} value={id}>{name}</NativeSelectOption>)}</NativeSelect>
    </label>
    <label className="flex min-h-11 items-center gap-2 text-sm">
      <input type="checkbox" checked={showCancelled} onChange={event => setShowCancelled(event.target.checked)} />Mostrar cancelados
    </label>
  </>;

  return <div ref={listRoot}><section aria-busy={loading} aria-label="Extrato de transações" className="flex flex-col gap-3">
    <div className="flex flex-col gap-2 lg:flex-row lg:items-center">
      <div className="relative min-w-0 flex-1">
        <SearchIcon aria-hidden="true" className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
                <Input ref={search} aria-label="Buscar transação, categoria ou valor" value={query} enterKeyHint="search" autoComplete="off" onChange={event => setQuery(event.target.value)} placeholder="Descrição, categoria ou valor" className={query ? "pr-11 pl-8" : "pl-8"}
          onKeyDown={event => { if (event.key === "Enter" && window.matchMedia("(pointer: coarse)").matches) event.currentTarget.blur(); }} />
        {query && <Button type="button" variant="ghost" size="icon" className="absolute top-0 right-0" onClick={() => { setQuery(""); search.current?.focus(); }}><XIcon aria-hidden="true" /><span className="sr-only">Limpar busca</span></Button>}
      </div>
      <div className="flex items-center gap-2">
        <SegmentedControl className="flex-1" label="Filtrar transações por tipo" value={filter} onChange={setFilter}
          items={[
            { value: "all", label: "Todas", count: unavailable ? undefined : counts.all },
            { value: "income", label: "Receitas", count: unavailable ? undefined : counts.income },
            { value: "expense", label: "Despesas", count: unavailable ? undefined : counts.expense },
          ]} />
        {anchored ? <Popover.Root>
          <Popover.Trigger render={filterButton} />
          <Popover.Portal>
            <Popover.Positioner align="end" sideOffset={8} collisionPadding={12} className="z-30">
              <Popover.Popup className="menu-surface grid w-72 max-w-[calc(100vw-1.5rem)] gap-3 p-3">
                <Popover.Title className="text-sm font-medium">Filtros de transações</Popover.Title>
                {filterFields}
                {hasFilters && <Popover.Close render={<Button type="button" variant="ghost" onClick={clearFilters} />}>Limpar filtros</Popover.Close>}
              </Popover.Popup>
            </Popover.Positioner>
          </Popover.Portal>
        </Popover.Root> : <Dialog>
          <DialogTrigger render={filterButton} />
          <DialogContent confirmDiscard={false}>
            <DialogHeader><DialogTitle>Filtros de transações</DialogTitle></DialogHeader>
            {filterFields}
            <div className="flex gap-2">
              {hasFilters && <DialogClose render={<Button type="button" variant="outline" onClick={clearFilters} />}>Limpar filtros</DialogClose>}
              <DialogClose render={<Button type="button" className="flex-1" />}>Ver {filteredRows.length === 1 ? "1 transação" : `${filteredRows.length} transações`}</DialogClose>
            </div>
          </DialogContent>
        </Dialog>}
      </div>
    </div>

      <div className="flex flex-wrap items-center justify-between gap-x-2 px-1">
        <div className="flex flex-col min-[380px]:flex-row min-[380px]:items-center min-[380px]:gap-x-2">
          <h2 className="font-medium">Lançamentos</h2>
          <p className="text-xs tabular-nums text-muted-foreground" role="status">{loading ? "Carregando…" : unavailable ? "Lançamentos indisponíveis" : `${filteredRows.length} ${filteredRows.length === 1 ? "transação" : "transações"}`}</p>
        </div>
        <a href="#previsoes" className="ml-auto inline-flex min-h-11 items-center gap-1 text-xs font-medium text-muted-foreground underline-offset-4 hover:text-foreground hover:underline md:text-sm">Ver despesas previstas<ArrowDownIcon aria-hidden="true" className="size-3.5" /></a>
      </div>
      {!loading && !unavailable && extraFilterCount > 0 && <div role="group" aria-label="Filtros ativos" className="-mt-2 flex flex-wrap gap-2">
        {accountId && <ActiveFilter label={accountName ?? "Conta sem lançamentos"} filter="conta" onRemove={() => setAccountId("")} />}
        {categoryId && <ActiveFilter label={categoryName ?? "Categoria sem lançamentos"} filter="categoria" onRemove={() => setCategoryId("")} />}
        {showCancelled && <ActiveFilter label="Com cancelados" filter="cancelados" onRemove={() => setShowCancelled(false)} />}
      </div>}

    <div>{loading ? <ListSkeleton rows={3} rowClassName="min-h-28 xl:min-h-16" /> : !filteredRows.length ? <Empty><EmptyDescription>{unavailable ? transactionsUnavailableText : rows.length ? "Nenhuma transação corresponde aos filtros." : empty}</EmptyDescription>{hasFilters && !unavailable && <Button type="button" variant="outline" onClick={clearFilters}>Limpar filtros</Button>}</Empty> : <>
      <div className="flex flex-col gap-4 xl:hidden">
        {grouped.map(([date, items]) => <section key={date} aria-label={formatDate(date)}>
          <h3 className="mb-1 px-1 text-xs tabular-nums text-muted-foreground">{formatDay(date)}</h3>
          <ul className="divide-y divide-border rounded-xl bg-card">{items.map(row => <TransactionCard key={row.id} isNew={newTransactionIds.includes(row.id)} row={row} rows={rows} transactionActions={transactionActions} />)}</ul>
        </section>)}
      </div>

      <div className="hidden overflow-x-auto rounded-xl bg-card xl:block">
        <div className="grid grid-cols-[6rem_minmax(12rem,2fr)_minmax(8rem,1fr)_minmax(10rem,1.4fr)_minmax(7rem,1fr)_2rem] items-center gap-3 border-b border-border bg-muted/40 px-4 py-2.5 text-xs text-muted-foreground">
          <span>Data</span><span>Descrição</span><span>Categoria</span><span>Conta</span><span className="text-right">Valor</span><span className="sr-only">Ações</span>
        </div>
        <ul>{filteredRows.map(row => <TransactionTableRow key={row.id} isNew={newTransactionIds.includes(row.id)} row={row} rows={rows} transactionActions={transactionActions} />)}</ul>
      </div>
    </>}</div>
  </section></div>;
}

function ActiveFilter({ label, filter, onRemove }: { label: string; filter: string; onRemove: () => void }) {
  return <Button type="button" variant="secondary" className="max-w-full" onClick={onRemove}><span className="truncate">{label}</span><XIcon aria-hidden="true" /><span className="sr-only">Remover filtro de {filter}</span></Button>;
}

function TransactionCard({ row, rows, transactionActions, isNew }: { isNew: boolean; row: TransactionOption; rows: TransactionOption[]; transactionActions?: Props["transactionActions"] }) {
  const category = row.allocations?.find(item => item.categoryName)?.categoryName;
  const accounts = transactionAccounts(row);
  const content = <span className="flex min-w-0 flex-1 items-start justify-between gap-3">
    <span className="grid min-w-0 gap-0.5">
      <span className="line-clamp-2 text-sm font-medium [overflow-wrap:anywhere]">{row.description}</span>
      <span className="text-xs text-muted-foreground [overflow-wrap:anywhere]">{[category ?? transactionKindLabel(row), accounts].filter(Boolean).join(" · ")}</span>
      {row.reviewStatus === "needs_review" && <span><Badge variant="outline">Precisa revisar</Badge></span>}
    </span>
    <span className={`max-w-[48%] shrink-0 text-right text-sm font-medium tabular-nums [overflow-wrap:anywhere] ${transactionTone(row)}`}>{transactionAmount(row)}</span>
  </span>;
  return <li data-transaction-id={row.id} className={`min-w-0 ${isNew ? "new-transaction" : ""}`}>
    {transactionActions || row.notes || row.entries?.length ? <details className="group text-xs">
      <summary className="flex min-h-14 cursor-pointer list-none items-center gap-2 px-3 py-2.5 [&::-webkit-details-marker]:hidden">
        {content}
        <ChevronDownIcon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground group-open:rotate-180 motion-safe:transition-transform" />
      </summary>
      <div className="grid gap-3 px-3 pb-3 text-muted-foreground">{row.notes && <p className="whitespace-pre-wrap">{row.notes}</p>}<TransactionMeta row={row} />{transactionActions && <ActionButtons row={row} rows={rows} actions={transactionActions} />}</div>
    </details> : <div className="flex min-h-14 items-center px-3 py-2.5">{content}</div>}
  </li>;
}

function TransactionTableRow({ row, rows, transactionActions, isNew }: { isNew: boolean; row: TransactionOption; rows: TransactionOption[]; transactionActions?: Props["transactionActions"] }) {
  const category = row.allocations?.find(item => item.categoryName)?.categoryName ?? (row.allocations?.length ? "Sem categoria" : "—");
  const accounts = transactionAccounts(row) || "—";
  return <li data-transaction-id={row.id} className={`grid grid-cols-[6rem_minmax(12rem,2fr)_minmax(8rem,1fr)_minmax(10rem,1.4fr)_minmax(7rem,1fr)_2rem] items-center gap-3 border-b border-border px-4 py-3 text-sm last:border-b-0 ${isNew ? "new-transaction" : ""}`}>
    <span className="text-xs text-muted-foreground">{formatDate(row.occurredOn)}</span><div className="min-w-0"><p className="truncate font-medium">{row.description}</p><p className="truncate text-xs text-muted-foreground">{row.investmentFlow ? transactionKindLabel(row) : row.counterpartyName ?? transactionKindLabel(row)}</p>{row.reviewStatus === "needs_review" && <Badge variant="outline" className="mt-1">Precisa revisar</Badge>}</div><span className="truncate text-xs text-muted-foreground">{category}</span><span className="truncate text-xs text-muted-foreground" title={accounts}>{accounts}</span><span className={`text-right text-sm tabular-nums ${transactionTone(row)}`}>{transactionAmount(row)}</span><details className="relative"><summary className="flex size-8 cursor-pointer list-none items-center justify-center rounded-md text-muted-foreground hover:bg-muted"><span aria-hidden="true">···</span><span className="sr-only">Detalhes e ações de {row.description}</span></summary><div className="absolute right-0 z-10 mt-1 w-72 rounded-lg bg-popover p-3 shadow-lg ring-1 ring-foreground/15"><TransactionMeta row={row} />{row.notes && <p className="mt-2 whitespace-pre-wrap text-xs text-muted-foreground">{row.notes}</p>}{transactionActions && <ActionButtons row={row} rows={rows} actions={transactionActions} />}</div></details>
  </li>;
}

function TransactionMeta({ row }: { row: TransactionOption }) {
  return <div className="grid gap-2">{row.entries?.length ? <div><p className="font-medium text-foreground">Contas movimentadas</p>{row.entries.map((entry, index) => <p key={`${entry.accountId}-${index}`} className="mt-1 flex justify-between gap-2"><span className="truncate">{entry.accountName}</span><span className="shrink-0 tabular-nums">{formatCurrencyMinor(entry.amountMinor, entry.currency)}</span></p>)}</div> : null}{row.allocations?.length ? <div><p className="font-medium text-foreground">Categorias</p>{row.allocations.map((item, index) => <p key={`${item.categoryId}-${index}`} className="mt-1 flex justify-between gap-2"><span>{item.categoryName ?? "Sem categoria"}</span><span className="tabular-nums">{formatCurrencyMinor(item.amountMinor, row.entries?.[0]?.currency ?? "BRL")}</span></p>)}</div> : null}{(row.reversalOfTransactionId || Boolean(row.reversedByTransactionIds?.length)) && <div><p className="font-medium text-foreground">Vínculos</p>{row.reversalOfTransactionId && <a className="block min-h-8 pt-2 text-primary underline-offset-4 hover:underline" href={`#transaction-${row.reversalOfTransactionId}`}>Reverte o lançamento {row.reversalOfTransactionId.slice(0, 8)}</a>}{row.reversedByTransactionIds?.map(id => <a key={id} className="block min-h-8 pt-2 text-primary underline-offset-4 hover:underline" href={`#transaction-${id}`}>Revertido pelo lançamento {id.slice(0, 8)}</a>)}</div>}{row.revisions?.length ? <div><p className="font-medium text-foreground">Revisões</p>{row.revisions.map(revision => <p key={revision.id} className="mt-1">Revisão {revision.revisionNumber} · {revision.reason} · {revision.actor} ({revision.source}) · {new Date(revision.createdAt).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" })}</p>)}</div> : null}</div>;
}

function ActionButtons({ row, rows: _rows, actions }: { row: TransactionOption; rows: TransactionOption[]; actions: NonNullable<Props["transactionActions"]> }) {
  if (row.kind === "investment") return null;
  return <div className="mt-2 flex flex-wrap gap-2"><Button type="button" variant="outline" onClick={() => actions.correct(row)}>Corrigir dados ou categoria</Button>{row.canReverse && <Button type="button" variant="outline" onClick={() => actions.reverse(row)}>Cancelar lançamento</Button>}</div>;
}
