"use client";

import { useRef, useState, type FormEvent } from "react";
import { createdIdResponseSchemaEnvelope, reserveSettingsSchema, type InvestmentSummary } from "@finance/contracts";
import { Button } from "./ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "./ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "./ui/dialog";
import { Input } from "./ui/input";
import { categoryPath } from "./category-path";
import { formatCurrencyMinor, formatDate, majorInputFromMinor, parseMajorToMinor } from "./finance-format";
import { investmentCategoryLabels } from "./investment-categories";
import type { CategoryOption } from "./workspace-types";

const money = (value: string | null) => value === null ? "Não informado" : formatCurrencyMinor(value, "BRL");
const decimal = (value: string) => majorInputFromMinor(value).replace(/,00$/, "");

export function EmergencyReserve({ investment, accounts, categories, csrf, refreshReport }: {
  investment: InvestmentSummary; accounts: InvestmentSummary["accounts"]; refreshReport?: () => void; categories?: CategoryOption[]; csrf?: string;
}) {
  const { reserve, portfolio } = investment;
  const { settings, progressBasisPoints, coverageHundredths } = reserve;
  const [draft, setDraft] = useState<typeof settings | null>(null);
  const stale = draft !== null && draft.version !== settings.version;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const pending = useRef<{ body: string; key: string } | null>(null);
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!csrf || busy || !draft || stale) return;
    const form = new FormData(event.currentTarget);
    const goal = String(form.get("goal")).trim();
    const parsed = reserveSettingsSchema.safeParse({
      goalMinor: goal ? parseMajorToMinor(goal) ?? "" : null,
      essentialCategoryIds: form.getAll("essential"), version: draft.version,
    });
    if (!parsed.success) return setError("Confira a meta positiva em reais e as categorias.");
    const body = JSON.stringify(parsed.data);
    if (pending.current?.body !== body) pending.current = { body, key: crypto.randomUUID() };
    setBusy(true);
    try {
      const response = await fetch("/api/v1/investments/reserve", { method: "POST", body, headers: {
        "content-type": "application/json", "x-csrf-token": csrf, "idempotency-key": pending.current.key,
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
  const metrics = [
    ...(portfolio.immediateMinor === undefined ? [] : [["Liquidez imediata confirmada", money(portfolio.immediateMinor)]]),
    ["Meta", settings.goalMinor ? money(settings.goalMinor) : "Sem meta"],
    ["Cobertura", coverageHundredths === null ? "Sem média" : decimal(coverageHundredths) + " meses"],
    ["Essenciais por mês", money(reserve.monthlyEssentialMinor)],
    ["Rendimento da reserva", money(portfolio.reserve.gainMinor)],
    ["Carteira estratégica", money(portfolio.strategic.amountMinor)],
    ["Rendimento estratégico", money(portfolio.strategic.gainMinor)],
    ["Patrimônio financeiro", investment.financialWealthMinor === null ? "Posição incompleta" : money(investment.financialWealthMinor)],
  ];
  return <Card className="gap-3">
    <CardHeader className="flex flex-wrap items-center justify-between gap-2">
      <CardTitle><h2>Reserva de emergência</h2></CardTitle>
      {categories && <Button variant="outline" disabled={!csrf} onClick={() => { setDraft(settings); setError(""); }}>Configurar reserva</Button>}
    </CardHeader>
    <CardContent className="grid min-w-0 gap-3 text-sm [overflow-wrap:anywhere]">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <strong className="font-mono text-xl">{money(portfolio.reserve.amountMinor)}</strong>
        {progressBasisPoints && <span>{decimal(progressBasisPoints)}% da meta</span>}
      </div>
      {progressBasisPoints && <progress aria-label="Progresso da reserva" className="h-2 w-full accent-primary" max={10000} value={Number(progressBasisPoints)} />}
      <dl className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {metrics.map(([label, value]) => <div key={label}><dt className="text-muted-foreground">{label}</dt><dd className="font-mono">{value}</dd></div>)}
      </dl>
      {portfolio.liquidity.length > 0 && <ul className="divide-y border-t">{portfolio.liquidity.map(item => {
        const account = accounts.find(row => row.accountId === item.accountId);
        return <li key={item.lotId ?? item.accountId + item.category} className="flex flex-wrap justify-between gap-2 pt-2">
          <span>{account?.name} {account && formatDate(item.valueOn ?? account.referenceOn)} · {item.assetName ?? investmentCategoryLabels[item.category]} · {money(item.amountMinor)}</span>
          <span>Liquidez {item.terms ?? "não informada"}</span>
        </li>;
      })}</ul>}
      <CardDescription>Todas as contas · Rendimentos acumulados por finalidade. Média das categorias essenciais nos seis meses fechados anteriores a {formatDate(reserve.expensesBefore)}.
        {portfolio.incomplete && " Posição parcial. Valores e cobertura consideram apenas classes informadas."}</CardDescription>
    </CardContent>
    {draft && <Dialog open onOpenChange={open => { if (!open && !busy) setDraft(null); }}>
      <DialogContent showCloseButton={!busy}>
        <DialogHeader><DialogTitle>Configurar reserva</DialogTitle>
          <DialogDescription>Deixe a meta em branco para removê-la. Marque cada categoria essencial, incluindo as subcategorias desejadas.</DialogDescription>
        </DialogHeader>
        <form key={draft.version} onSubmit={save} className="grid gap-4">
          <label>Meta (R$)<Input name="goal" inputMode="decimal" defaultValue={majorInputFromMinor(draft.goalMinor)} /></label>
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
            {stale && <Button type="button" variant="outline" disabled={busy} onClick={() => { setDraft(settings); setError(""); }}>Carregar versão atual</Button>}
            <Button type="submit" disabled={busy || stale}>Salvar configuração</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>}
  </Card>;
}
