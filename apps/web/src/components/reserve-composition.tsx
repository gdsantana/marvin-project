"use client";

import { useWorkspaceClient } from "./workspace-client";

import { useRef, useState, type FormEvent } from "react";
import { createdIdResponseSchemaEnvelope, investmentCategorySchema, monthlySummaryResponseSchema, reclassifyPositionSchema, type InvestmentSummary } from "@finance/contracts";
import { Button } from "./ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "./ui/dialog";
import { Input } from "./ui/input";
import { NativeSelect } from "./ui/native-select";
import { formatCurrencyMinor, formatDate, majorInputFromMinor, parseMajorToMinor, todayCivil } from "./finance-format";
import { investmentCategoryLabels } from "./investment-categories";

type Accounts = InvestmentSummary["accounts"];

export function ReserveComposition({ accounts: initialAccounts, selectedId, csrf, disabled, close, saved }: {
  accounts: Accounts; disabled: boolean; selectedId?: string; csrf: string; close: () => void; saved: () => void;
}) {
  const { request } = useWorkspaceClient();
  const [accounts, setAccounts] = useState(initialAccounts);
  const [conflict, setConflict] = useState(false);
  const [notice, setNotice] = useState("");
  const [accountId, setAccountId] = useState(selectedId ?? (accounts.length === 1 ? accounts[0].accountId : ""));
  const [adding, setAdding] = useState(true);
  const [category, setCategory] = useState("");
  const [amount, setAmount] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const pending = useRef<{ body: string; key: string } | null>(null);
  const account = accounts.find(item => item.accountId === accountId);
  const balances = account?.portfolio[adding ? "strategic" : "reserve"].byCategory;
  const choices = investmentCategorySchema.options.filter(key => BigInt(balances?.[key] ?? 0) > 0n);
  const selected = choices.find(key => key === category) ?? (choices.length === 1 ? choices[0] : undefined);
  const available = selected && balances?.[selected];
  const terms = account?.portfolio.liquidity.find(row => row.category === selected)?.terms;
  function reset() {
    setCategory("");
    setAmount("");
    setError("");
  }
  async function reload() {
    setBusy(true);
    try {
      const today = todayCivil();
      const response = await request(`/api/v1/reports/summary?from=${today}&to=${today}`, { cache: "no-store" });
      const result = monthlySummaryResponseSchema.parse(await response.json());
      if (!result.ok || !result.data.investments) return setError("Não foi possível atualizar a posição. Tente novamente.");
      const rows = result.data.investments.accounts.map(row => ({
        ...row, name: initialAccounts.find(item => item.accountId === row.accountId)?.name ?? row.name,
      }));
      setAccounts(rows);
      if (!rows.some(row => row.accountId === accountId)) setAccountId("");
      reset();
      pending.current = null;
      setConflict(false);
      setNotice("Posição mais recente carregada. Confira a data e o saldo antes de informar o valor novamente.");
    } catch {
      setError("Não foi possível atualizar a posição. Tente novamente.");
    } finally {
      setBusy(false);
    }
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!account || !available || busy || disabled || conflict) return;
    const liquidity = String(new FormData(event.currentTarget).get("liquidity") ?? "").trim();
    const input = reclassifyPositionSchema.safeParse({
      accountId, expectedPositionId: account.positionId ?? null, referenceOn: account.referenceOn,
      category: selected, amountMinor: parseMajorToMinor(amount),
      fromPurpose: adding ? "strategic" : "reserve", toPurpose: adding ? "reserve" : "strategic",
      ...(liquidity && { liquidity }),
    });
    if (!input.success || BigInt(input.data.amountMinor) > BigInt(available))
      return setError("Informe um valor positivo dentro do saldo disponível.");
    const body = JSON.stringify(input.data);
    if (pending.current?.body !== body) pending.current = { body, key: crypto.randomUUID() };
    setBusy(true);
    setError("");
    try {
      const response = await request("/api/v1/investments/positions/reclassify", { method: "POST", body, headers: {
        "content-type": "application/json", ...(csrf && { "x-csrf-token": csrf }), "idempotency-key": pending.current.key,
      } });
      const result = createdIdResponseSchemaEnvelope.parse(await response.json());
      if (!result.ok) {
        setNotice("");
        setConflict(result.error.code === "CONFLICT");
        return setError(result.error.message);
      }
      saved();
    } catch {
      setError("Não foi possível confirmar a alteração. Tente novamente.");
    } finally {
      setBusy(false);
    }
  }
  return <Dialog open onOpenChange={open => { if (!open && !busy) close(); }}>
    <DialogContent showCloseButton={!busy}>
      <DialogHeader><DialogTitle>Composição da reserva</DialogTitle>
        <DialogDescription>Altere a finalidade de um valor já aplicado. O caixa e o total investido permanecem iguais.</DialogDescription>
      </DialogHeader>
      <form onSubmit={submit} className="grid min-w-0 gap-4">
        {notice && <p role="status" className="text-sm text-muted-foreground">{notice}</p>}
        <fieldset disabled={busy || conflict} className="grid min-w-0 gap-3 text-sm">
          <label className="grid min-w-0 gap-1">Conta de investimento
            <NativeSelect className="w-full" value={accountId} onChange={event => { reset(); setAccountId(event.target.value); }}>
              <option value="">Selecione a conta</option>
              {accounts.map(row => <option key={row.accountId} value={row.accountId}>{row.name}</option>)}
            </NativeSelect>
          </label>
          {account?.lastOperationOn ? <p>Selecione essa conta em Investimentos e use Reclassificar no lote em Ativos e compras.</p> : account && <>
            <label className="grid gap-1">Destino
              <NativeSelect className="w-full" value={adding ? "reserve" : "strategic"} onChange={event => { reset(); setAdding(event.target.value === "reserve"); }}>
                <option value="reserve">Destinar à reserva</option>
                <option value="strategic">Devolver à carteira de longo prazo</option>
              </NativeSelect>
            </label>
            {choices.length ? <label className="grid gap-1">Classe de investimento
              <NativeSelect className="w-full" value={selected ?? ""} onChange={event => { reset(); setCategory(event.target.value); }}>
                <option value="">Selecione a classe</option>
                {choices.map(key => <option key={key} value={key}>{investmentCategoryLabels[key]}</option>)}
              </NativeSelect>
            </label> : <p>Não há saldo informado na {adding ? "carteira de longo prazo" : "reserva"} desta conta.</p>}
            {available && <>
              <p className="text-muted-foreground">Disponível em {formatDate(account.referenceOn)} · {formatCurrencyMinor(available, "BRL")}</p>
              <div className="flex items-end gap-2">
                <label className="grid min-w-0 grow gap-1">Valor (R$)
                  <Input required inputMode="decimal" value={amount} placeholder="0,00" onChange={event => setAmount(event.target.value)} />
                </label>
                <Button type="button" variant="outline" onClick={() => setAmount(majorInputFromMinor(available))}>Usar total</Button>
              </div>
              {adding && selected && account.portfolio.reserve.byCategory[selected] && !terms
                ? <p className="text-muted-foreground">A liquidez desta classe continuará desconhecida. Use Corrigir posição para informar o prazo do saldo total.</p>
                : adding && <label className="grid gap-1">Liquidez da reserva
                <Input key={accountId + selected + account.positionId} name="liquidity" maxLength={80} readOnly={!!terms} defaultValue={terms ?? ""} placeholder="Opcional, ex. D+1" />
              </label>}
            </>}
          </>}
        </fieldset>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <DialogFooter>
          <Button type="button" variant="outline" disabled={busy} onClick={close}>Cancelar</Button>
          {conflict ? <Button type="button" disabled={busy} onClick={reload}>Recarregar posição</Button>
            : <Button type="submit" disabled={busy || !available || !!account?.lastOperationOn || disabled || !amount}>{adding ? "Destinar à reserva" : "Devolver à carteira"}</Button>}
        </DialogFooter>
      </form>
    </DialogContent>
  </Dialog>;
}
