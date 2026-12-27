"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { ArrowRightIcon } from "lucide-react";
import { readAnswer } from "@/lib/contract-schemas";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { formatCurrencyMinor, formatDate } from "./finance-format";
import { categoryTransactions, type CategoryField, type CategoryRow, type Period } from "./reports-data";
import { useWorkspaceClient } from "./workspace-client";
import { ListSkeleton } from "./workspace-skeleton";
import type { TransactionOption } from "./workspace-types";

export type CategorySelection = CategoryRow & Period & { field: CategoryField };

export function categoryEntriesHref({ id, from, to }: Pick<CategorySelection, "id" | "from" | "to">) {
  return `/entries?${new URLSearchParams({ category: id ?? "none", from, to })}`;
}

/** The movements behind one category amount, with the part allocated to it. */
export function CategoryTransactionsDialog({ selection, currency, reloadToken, onClose }: {
  selection: CategorySelection | null; currency: string; reloadToken: number; onClose: () => void;
}) {
  // The last selection stays rendered while the dialog closes.
  const [shown, setShown] = useState(selection);
  if (selection && selection !== shown) setShown(selection);
  return <Dialog open={selection !== null} onOpenChange={open => { if (!open) onClose(); }}>
    <DialogContent className="sm:max-w-xl" bodyClassName="grid-rows-[auto_minmax(0,1fr)_auto] content-stretch overflow-hidden">
      {shown && <CategoryTransactions key={JSON.stringify(shown)} selection={shown} currency={currency} reloadToken={reloadToken} />}
    </DialogContent>
  </Dialog>;
}

function CategoryTransactions({ selection, currency, reloadToken }: { selection: CategorySelection; currency: string; reloadToken: number }) {
  const { request } = useWorkspaceClient();
  const router = useRouter();
  const [rows, setRows] = useState<TransactionOption[]>();
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const { id, name, field, from, to } = selection;

  useEffect(() => {
    const controller = new AbortController();
    setFailed(false);
    request(`/api/v1/transactions?${new URLSearchParams({ from, to })}`, { cache: "no-store", signal: controller.signal })
      .then(async response => {
        if (response.status === 401 && !controller.signal.aborted) router.replace("/login");
        const result = await readAnswer(response, contracts => contracts.transactionsResponseSchema);
        if (!result.ok) throw new Error(result.error.message);
        if (!controller.signal.aborted) setRows(result.data);
      })
      .catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, [request, router, from, to, reloadToken, attempt]);

  const items = rows && categoryTransactions(rows, id, field);
  const total = items?.reduce((sum, item) => sum + item.amount, 0n);
  const money = (amount: bigint) => formatCurrencyMinor(amount.toString(), currency);
  return <>
    <div className="grid gap-1 pr-10">
      <DialogTitle className="[overflow-wrap:anywhere]">{name}</DialogTitle>
      <DialogDescription>{field === "incomeMinor" ? "Receitas" : "Despesas"} de {formatDate(from)} a {formatDate(to)}</DialogDescription>
      {items && <p className="flex flex-wrap items-baseline gap-x-2 pt-1">
        <strong className="text-lg font-medium tabular-nums">{money(total!)}</strong>
        <span className="text-xs text-muted-foreground">{items.length} {items.length === 1 ? "transação" : "transações"}</span>
      </p>}
    </div>
    <div className="min-h-24 overflow-y-auto overscroll-contain" aria-busy={!items && !failed}>
      {failed ? <Alert variant="destructive"><AlertDescription>Não foi possível carregar as transações. <Button variant="outline" onClick={() => setAttempt(value => value + 1)}>Tentar novamente</Button></AlertDescription></Alert>
        : !items ? <ListSkeleton compact />
        : !items.length ? <p className="text-muted-foreground">Nenhuma transação nesta categoria e período.</p>
        : <ul className="divide-y divide-border">{items.map(({ row, amount, split }) => <li key={row.id} className="flex items-start justify-between gap-3 py-2.5">
          <div className="min-w-0">
            <p className="font-medium [overflow-wrap:anywhere]">{row.description}</p>
            <p className="text-xs text-muted-foreground">{[formatDate(row.occurredOn), row.entries?.[0]?.accountName, row.kind === "refund" && "Reembolso", split && "Parte de um rateio"].filter(Boolean).join(" · ")}</p>
          </div>
          <span className="shrink-0 text-xs leading-5 tabular-nums">{money(amount)}</span>
        </li>)}</ul>}
    </div>
    <Link href={categoryEntriesHref(selection)} className="inline-flex min-h-(--control-height) w-fit items-center gap-1 text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline">
      Abrir em Transações <ArrowRightIcon aria-hidden="true" className="size-3.5" />
    </Link>
  </>;
}
