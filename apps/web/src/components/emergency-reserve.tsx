"use client";

import { useWorkspaceMutation } from "./workspace-client";

import { useRef, useState, type FormEvent } from "react";
import { createdIdResponseSchemaEnvelope, reserveSettingsSchema, type InvestmentSummary } from "@finance/contracts";
import { Button } from "./ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "./ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "./ui/dialog";
import { ReserveComposition } from "./reserve-composition";
import { NativeSelect } from "./ui/native-select";
import { Input } from "./ui/input";
import { categoryPath } from "./category-path";
import { formatCurrencyMinor, formatDate, majorInputFromMinor, parseMajorToMinor } from "./finance-format";
import { investmentCategoryLabels } from "./investment-categories";
import type { CategoryOption } from "./workspace-types";

const money = (value: string | null) => value === null ? "Não informado" : formatCurrencyMinor(value, "BRL");
const decimal = (value: string) => majorInputFromMinor(value).replace(/,00$/, "");

export function EmergencyReserve({ investment, accounts, categories, csrf, refreshReport, selectedId }: {
  selectedId?: string;
  investment: InvestmentSummary; accounts: InvestmentSummary["accounts"]; refreshReport?: () => void; categories?: CategoryOption[]; csrf?: string;
}) {
  const { request, canWrite } = useWorkspaceMutation(csrf);
  const { reserve, portfolio } = investment;
  const { settings, progressBasisPoints, coverageHundredths } = reserve;
  const [draft, setDraft] = useState<typeof settings | null>(null);
  const [months, setMonths] = useState(false);
  const [composition, setComposition] = useState<typeof accounts | null>(null);
  const [status, setStatus] = useState("");
  function editGoal() {
    setMonths(!!settings.goalMonths);
    setDraft(settings);
    setError("");
    setStatus("");
  }
  const stale = draft !== null && draft.version !== settings.version;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const pending = useRef<{ body: string; key: string } | null>(null);
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canWrite || busy || !draft || stale) return;
    const form = new FormData(event.currentTarget);
    const goal = String(form.get("goal")).trim();
    const parsed = reserveSettingsSchema.safeParse({
      goalMinor: goal && !months ? parseMajorToMinor(goal) ?? "" : null,
      ...(months && goal && { goalMonths: Number(goal) }),
      essentialCategoryIds: form.getAll("essential"), version: draft.version,
    });
    if (!parsed.success) return setError("Use uma meta positiva em reais ou meses inteiros e confira as categorias.");
    const body = JSON.stringify(parsed.data);
    if (pending.current?.body !== body) pending.current = { body, key: crypto.randomUUID() };
    setBusy(true);
    try {
      const response = await request("/api/v1/investments/reserve", { method: "POST", body, headers: {
        "content-type": "application/json", ...(csrf && { "x-csrf-token": csrf }), "idempotency-key": pending.current.key,
      } });
      const result = createdIdResponseSchemaEnvelope.parse(await response.json());
      if (!result.ok) {
        if (result.error.code === "CONFLICT") refreshReport?.();
        return setError(result.error.message);
      }
      setDraft(null);
      refreshReport?.();
    } catch {
      setError("Não foi possível confirmar a configuração. Tente novamente.");
    } finally {
      setBusy(false);
    }
  }
  const goalLabel = settings.goalMonths
    ? `${settings.goalMonths} ${settings.goalMonths === 1 ? "mês" : "meses"} · ${reserve.targetMinor ? money(reserve.targetMinor) : "Sem média"}`
    : settings.goalMinor ? money(settings.goalMinor) : "Sem meta";
  const metrics = [
    ...(portfolio.immediateMinor === undefined ? [] : [["Liquidez imediata confirmada", money(portfolio.immediateMinor)]]),
    ["Meta", goalLabel],
    ["Cobertura", coverageHundredths === null ? "Sem média" : decimal(coverageHundredths) + (coverageHundredths === "100" ? " mês" : " meses")],
    ["Essenciais por mês", money(reserve.monthlyEssentialMinor)],
    ["Rendimento da reserva", money(portfolio.reserve.gainMinor)],
  ];
  const wealth = [
    ["Carteira estratégica", money(portfolio.strategic.amountMinor)],
    ["Rendimento estratégico", money(portfolio.strategic.gainMinor)],
    [portfolio.incomplete ? "Patrimônio conhecido" : "Patrimônio financeiro", money(investment.knownFinancialWealthMinor)],
  ];
  return <Card className="gap-3">
    <CardHeader className="flex flex-wrap items-center justify-between gap-2">
      <CardTitle><h2>Reserva de emergência</h2></CardTitle>
      {categories && <div className="grid w-full gap-2 sm:flex sm:w-auto">
        {accounts.length > 0 && <Button variant="outline" disabled={!canWrite} onClick={() => { setStatus(""); setComposition(accounts); }}>Composição da reserva</Button>}
        <Button variant="outline" disabled={!canWrite} onClick={editGoal}>Configurar meta</Button>
      </div>}
    </CardHeader>
    <CardContent className="grid min-w-0 gap-3 text-sm [overflow-wrap:anywhere]">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <strong className="font-mono text-xl text-primary">{money(portfolio.reserve.amountMinor)}</strong>
        {progressBasisPoints && <span>{decimal(progressBasisPoints)}% da meta</span>}
      </div>
      {progressBasisPoints && <progress aria-label="Progresso da reserva" className="h-2 w-full accent-primary" max={10000} value={Number(BigInt(progressBasisPoints) > 10000n ? 10000n : BigInt(progressBasisPoints))} />}
      <dl className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {metrics.map(([label, value]) => <div key={label}><dt className="text-muted-foreground">{label}</dt><dd className="font-mono">{value}</dd></div>)}
      </dl>
      {status && <p role="status" className="text-primary">{status}</p>}
      {categories && accounts.length > 0 && portfolio.reserve.amountMinor === "0" && <p className="text-muted-foreground">Use Composição da reserva para destinar valores já aplicados. A meta é opcional.</p>}
      {portfolio.liquidity.length > 0 && <ul className="divide-y border-t">{portfolio.liquidity.map(item => {
        const account = accounts.find(row => row.accountId === item.accountId);
        return <li key={item.lotId ?? item.accountId + item.category} className="flex flex-wrap justify-between gap-2 pt-2">
          <span>{account?.name} {account && formatDate(item.valueOn ?? account.referenceOn)} · {item.assetName ?? investmentCategoryLabels[item.category]} · {money(item.amountMinor)}</span>
          <span>Liquidez {item.terms ?? "não informada"}</span>
        </li>;
      })}</ul>}
      <CardDescription>Média das categorias essenciais nos seis meses fechados anteriores a {formatDate(reserve.expensesBefore)}.</CardDescription>
      <div className="grid gap-2 border-t pt-3">
        <h3 className="font-medium">Patrimônio · Todas as contas</h3>
        <dl className="grid grid-cols-2 gap-3 md:grid-cols-3">
          {wealth.map(([label, value]) => <div key={label}><dt className="text-muted-foreground">{label}</dt><dd className="font-mono">{value}</dd></div>)}
        </dl>
        {portfolio.incomplete && <CardDescription>Posição parcial. Patrimônio e cobertura consideram apenas os valores informados.</CardDescription>}
      </div>
    </CardContent>
    {composition && <ReserveComposition accounts={composition} selectedId={selectedId} csrf={csrf ?? ""} disabled={!canWrite} close={() => setComposition(null)}
      saved={() => { setComposition(null); setStatus("Composição atualizada."); refreshReport?.(); }} />}
    {draft && <Dialog open onOpenChange={open => { if (!open && !busy) setDraft(null); }}>
      <DialogContent showCloseButton={!busy}>
        <DialogHeader><DialogTitle>Meta e despesas essenciais</DialogTitle>
          <DialogDescription>Deixe a meta em branco para removê-la. Marque cada categoria essencial, incluindo as subcategorias desejadas.</DialogDescription>
        </DialogHeader>
        <form key={draft.version} onSubmit={save} className="grid gap-4">
          <label className="grid gap-1">Tipo de meta
            <NativeSelect className="w-full" value={months ? "months" : "fixed"} onChange={event => setMonths(event.target.value === "months")}>
              <option value="fixed">Valor fixo</option><option value="months">Meses de cobertura</option>
            </NativeSelect>
          </label>
          {months ? <label className="grid gap-1">Meses de despesas essenciais
            <Input key="months" name="goal" type="number" min={1} step={1} inputMode="numeric" defaultValue={draft.goalMonths} />
            <span className="text-sm text-muted-foreground">A meta acompanha a média dos seis meses fechados. Sem despesas essenciais, o valor fica indisponível.</span>
          </label> : <label className="grid gap-1">Meta (R$)<Input key="fixed" name="goal" inputMode="decimal" defaultValue={majorInputFromMinor(draft.goalMinor)} /></label>}
          <fieldset className="max-h-[40dvh] overflow-y-auto">
            <legend>Despesas essenciais</legend>
            {categories?.filter(item => item.type === "expense" && !item.isArchived).map(item =>
              <label key={item.id} className="flex min-h-11 items-center gap-2 [overflow-wrap:anywhere]">
                <input type="checkbox" name="essential" value={item.id} defaultChecked={draft.essentialCategoryIds.includes(item.id)} />
                {categoryPath(item, categories)}
              </label>)}
          </fieldset>
          {stale ? <p role="alert">A configuração mudou durante a edição. Seu rascunho foi mantido. Carregar a versão atual descarta as alterações locais.</p>
            : error && <p role="alert">{error}</p>}
          <DialogFooter>
            {stale && <Button type="button" variant="outline" disabled={busy} onClick={editGoal}>Carregar versão atual</Button>}
            <Button type="submit" disabled={busy || stale || !canWrite}>Salvar configuração</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>}
  </Card>;
}
