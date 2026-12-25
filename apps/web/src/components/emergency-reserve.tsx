"use client";

import { useWorkspaceMutation } from "./workspace-client";

import { SettingsIcon } from "lucide-react";
import { useRef, useState, type FormEvent } from "react";
import dynamic from "next/dynamic";
import type { InvestmentSummary } from "@finance/contracts";
import { loadContracts } from "@/lib/contract-schemas";
import { Button } from "./ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "./ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "./ui/dialog";
import { NativeSelect } from "./ui/native-select";
import { Input } from "./ui/input";
import { categoryPath } from "./category-path";
import { formatCurrencyMinor, formatDate, majorInputFromMinor, parseMajorToMinor } from "./finance-format";
import { investmentCategoryLabels } from "./investment-categories";
import type { CategoryOption } from "./workspace-types";

const ReserveComposition = dynamic(() => import("./reserve-composition").then(module => module.ReserveComposition));

const money = (value: string | null) => value === null ? "Não informado" : formatCurrencyMinor(value, "BRL");
// Truncate to one decimal so an incomplete goal never reads as 100%.
const decimal = (value: string) => majorInputFromMinor((BigInt(value) / 10n * 10n).toString()).replace(/,00$|0$/, "");

export function EmergencyReserve({ investment, accounts, categories, csrf, refreshReport, selectedId }: {
  selectedId?: string;
  investment: InvestmentSummary; accounts: InvestmentSummary["accounts"]; refreshReport?: () => void; categories?: CategoryOption[]; csrf?: string;
}) {
  const { request, canWrite } = useWorkspaceMutation(csrf);
  const { reserve, portfolio } = investment;
  const { settings, coverageHundredths } = reserve;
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
    setBusy(true);
    const contracts = await loadContracts().catch(() => null);
    setBusy(false);
    if (!contracts) return setError("Não foi possível confirmar a configuração. Tente novamente.");
    const { createdIdResponseSchemaEnvelope, reserveSettingsSchema } = contracts;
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
  const partialCoverage = portfolio.incomplete && coverageHundredths !== null;
  const target = reserve.targetMinor && BigInt(reserve.targetMinor) > 0n ? BigInt(reserve.targetMinor) : null;
  const remaining = target === null ? null : target - BigInt(portfolio.reserve.amountMinor);
  const progress = target === null ? null : reserve.progressBasisPoints;
  const [configuring, setConfiguring] = useState(false);
  const title = "Configurar reserva";
  return <Card className="min-w-0 gap-4 [--card-spacing:1.25rem]">
    <CardHeader className="flex items-center justify-between gap-2">
      <CardTitle><h2>Reserva de emergência</h2></CardTitle>
      <Button variant="ghost" size="icon" className="-my-2.5 -mr-2 text-muted-foreground" aria-label={title}
        title={title} aria-haspopup="dialog" onClick={() => setConfiguring(true)}>
        <SettingsIcon className="size-5" />
      </Button>
    </CardHeader>
    <CardContent className="grid min-w-0 gap-4 text-sm [overflow-wrap:anywhere]">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <strong className="font-semibold tracking-tight tabular-nums text-2xl leading-tight">{money(portfolio.reserve.amountMinor)}</strong>
        {portfolio.incomplete && <span className="text-muted-foreground">Total parcial</span>}
      </div>
      <div className="flex flex-wrap items-baseline justify-between gap-2 font-medium tabular-nums">
        <span>{partialCoverage && "Cobertura parcial · "}{coverageHundredths === null ? "Sem média de despesas essenciais"
          : settings.goalMonths ? `${decimal(coverageHundredths)} de ${settings.goalMonths} ${settings.goalMonths === 1 ? "mês" : "meses"}`
          : `${decimal(coverageHundredths)} ${coverageHundredths === "100" ? "mês" : "meses"} de cobertura`}</span>
        {progress !== null && <span>{decimal(progress)}%</span>}
      </div>
      {progress !== null && <progress aria-label="Progresso da reserva" max={10000}
        value={Number(BigInt(progress) > 10000n ? 10000n : BigInt(progress))}
        className="h-2.5 w-full overflow-hidden rounded-full bg-muted [&::-moz-progress-bar]:bg-chart-1 [&::-webkit-progress-bar]:bg-muted [&::-webkit-progress-value]:rounded-full [&::-webkit-progress-value]:bg-chart-1" />}
      <dl className="grid grid-cols-2 gap-4 tabular-nums">
        <div><dt className="text-muted-foreground">Meta</dt>
          <dd className="font-semibold">{target !== null ? money(target.toString()) : settings.goalMonths ? `${settings.goalMonths} ${settings.goalMonths === 1 ? "mês" : "meses"}` : "Sem meta"}</dd></div>
        {remaining !== null && <div><dt className="text-muted-foreground">Faltam</dt>
          <dd className="font-semibold">{money(remaining > 0n ? remaining.toString() : "0")}</dd></div>}
        <div className="col-span-2 flex flex-wrap justify-between gap-x-2">
          <dt className="text-muted-foreground">Custo essencial mensal</dt>
          <dd className="font-medium">{reserve.monthlyEssentialMinor === null ? "Sem média" : money(reserve.monthlyEssentialMinor)}</dd>
        </div>
      </dl>
      {status && <p role="status" className="text-primary">{status}</p>}
    </CardContent>
    <Dialog open={configuring} onOpenChange={setConfiguring}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader><DialogTitle>{title}</DialogTitle></DialogHeader>
        <ReserveDetails investment={investment} accounts={accounts} />
        {categories && <div className="grid w-full gap-2 sm:flex sm:flex-wrap">
          {accounts.length > 0 && <Button variant="outline" disabled={!canWrite} onClick={() => { setConfiguring(false); setStatus(""); setComposition(accounts); }}>Composição da reserva</Button>}
          <Button variant="outline" disabled={!canWrite} onClick={() => { setConfiguring(false); editGoal(); }}>Configurar meta</Button>
        </div>}
      </DialogContent>
    </Dialog>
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


export function ReserveDetails({ investment, accounts }: { investment: InvestmentSummary; accounts: InvestmentSummary["accounts"] }) {
  const { reserve, portfolio } = investment;
  const { settings, progressBasisPoints, coverageHundredths } = reserve;
  const goalLabel = settings.goalMonths
    ? `${settings.goalMonths} ${settings.goalMonths === 1 ? "mês" : "meses"} · ${reserve.targetMinor ? money(reserve.targetMinor) : "Sem média"}`
    : settings.goalMinor ? money(settings.goalMinor) : "Sem meta";
  const partialCoverage = portfolio.incomplete && coverageHundredths !== null;
  const { amountMinor, gainMinor } = portfolio.reserve;
  const showGain = gainMinor !== null && (amountMinor !== "0" || gainMinor !== "0");
  const metrics = [
    ...(portfolio.immediateMinor === undefined ? [] : [["Liquidez imediata confirmada", money(portfolio.immediateMinor)]]),
    ["Meta", goalLabel],
    ...(showGain ? [["Rendimento acumulado", money(gainMinor)]] : []),
  ];
  return <div className="grid gap-3 [overflow-wrap:anywhere]">
    <dl className="grid gap-2">
      {metrics.map(([label, value]) => <div key={label} className="flex flex-wrap justify-between gap-2"><dt className="text-muted-foreground">{label}</dt><dd className="font-medium tabular-nums">{value}</dd></div>)}
    </dl>
    {progressBasisPoints && <p className="mt-2">{decimal(progressBasisPoints)}% da meta</p>}
    {portfolio.liquidity.length > 0 && <ul className="divide-y border-t">{portfolio.liquidity.map(item => {
      const account = accounts.find(row => row.accountId === item.accountId);
      return <li key={item.lotId ?? item.accountId + item.category} className="flex flex-wrap justify-between gap-2 pt-2">
        <span>{account?.name} {account && formatDate(item.valueOn ?? account.referenceOn)} · {item.assetName ?? investmentCategoryLabels[item.category]} · {money(item.amountMinor)}</span>
        <span>Liquidez {item.terms ?? "não informada"}</span>
      </li>;
    })}</ul>}
    {partialCoverage && <CardDescription className="pt-2">A cobertura considera apenas os valores informados.</CardDescription>}
    <CardDescription className="pt-2">Média das categorias essenciais nos seis meses fechados anteriores a {formatDate(reserve.expensesBefore)}.</CardDescription>
  </div>;
}
