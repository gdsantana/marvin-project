"use client";

import { useWorkspaceClient, useWorkspaceMutation } from "./workspace-client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { investmentCategories as categories } from "@finance/contracts/panel";
import { loadContracts, readAnswer } from "@/lib/contract-schemas";
import type {
  InvestmentPosition,
} from "@finance/contracts";
import { Alert, AlertDescription } from "./ui/alert";
import { Button } from "./ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "./ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "./ui/dialog";
import { Field, FieldLabel } from "./ui/field";
import { Input } from "./ui/input";
import { NativeSelect } from "./ui/native-select";
import { formatCurrencyMinor, formatDate, majorInputFromMinor, parseMajorToMinor, todayCivil } from "./finance-format";
import { investmentCategoryLabels } from "./investment-categories";

const path = "/api/v1/investments/positions";
const formatShare = new Intl.NumberFormat("pt-BR", { style: "percent", maximumFractionDigits: 1 });
const money = (value?: string | null) => value == null ? "Não informado" : formatCurrencyMinor(value, "BRL");

export function InvestmentPositions({ account, csrf, reloadToken, refreshReport }: {
  account: { accountId: string; name: string; openingDate: string };
  csrf?: string;
  reloadToken: number;
  refreshReport: () => void;
}) {
  const { request, canWrite } = useWorkspaceMutation(csrf);
  const [history, setHistory] = useState<InvestmentPosition[]>([]);
  const [referenceOn, setReferenceOn] = useState("");
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [refresh, setRefresh] = useState(0);
  const [draft, setDraft] = useState<{ correction?: InvestmentPosition } | null>(null);
  const [status, setStatus] = useState("");
  const trigger = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setLoadError("");
    async function load() {
      try {
        const response = await request(`${path}?accountId=${encodeURIComponent(account.accountId)}`, {
          cache: "no-store", signal: controller.signal,
        });
        const result = await readAnswer(response, contracts => contracts.investmentPositionHistoryResponseSchema);
        if (!result.ok) throw new Error(result.error.message);
        if (!controller.signal.aborted) setHistory(result.data);
      } catch (error) {
        if (!controller.signal.aborted) setLoadError(error instanceof Error && error.name === "Error" ? error.message : "Não foi possível carregar o histórico.");
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }
    void load();
    return () => controller.abort();
  }, [account.accountId, refresh, reloadToken, request]);

  const position = referenceOn ? history.find(row => row.referenceOn === referenceOn) : history[0];
  const previous = history.find(row => row.referenceOn === position?.previousOn);
  return <Card className="rounded-none py-0 ring-0 [--card-spacing:0px]">
    <CardHeader className="flex flex-wrap items-start justify-between gap-3">
      <div className="grid gap-1">
        <CardTitle><h2>Histórico da carteira</h2></CardTitle>
        <CardDescription className="[overflow-wrap:anywhere]">{account.name}</CardDescription>
      </div>
      <Button ref={trigger} type="button" disabled={!canWrite || loading || Boolean(loadError)} onClick={() => setDraft({})}>Registrar posição</Button>
    </CardHeader>
    <CardContent className="grid min-w-0 gap-4">
      {status && <p role="status" className="text-sm">{status}</p>}
      {loading && <p role="status" className={position ? "sr-only" : "text-sm text-muted-foreground"}>Carregando posições…</p>}
      {loadError && <Alert variant="destructive"><AlertDescription>{loadError} <Button variant="outline" onClick={() => setRefresh(value => value + 1)}>Tentar novamente</Button></AlertDescription></Alert>}
      {!position && !loading && !loadError && <p className="text-sm text-muted-foreground">Registre uma posição com os valores do extrato para começar o histórico.</p>}
      {position && <>
        <div className="flex flex-wrap items-end gap-2">
          <Field className="w-full sm:w-64">
            <FieldLabel htmlFor="position-reference">Data da posição</FieldLabel>
            <NativeSelect id="position-reference" className="w-full" value={position.referenceOn} onChange={event => setReferenceOn(event.target.value)}>
              {history.map(row => <option key={row.referenceOn} value={row.referenceOn}>
                {formatDate(row.referenceOn)}{row.usesOpeningCash ? " · Abertura" : ""}
              </option>)}
            </NativeSelect>
          </Field>
          {position.locked ? <p className="text-sm text-muted-foreground">Somente leitura desde a abertura dos lotes.</p> :
            <Button type="button" variant="outline" disabled={!canWrite || loading || Boolean(loadError)} onClick={() => setDraft({ correction: position })}>{position.id ? "Corrigir posição" : "Classificar abertura"}</Button>}
        </div>
        <dl className="grid gap-3 sm:grid-cols-2">
          <div><dt className="text-sm text-muted-foreground">{position.usesOpeningCash ? "Caixa inicial" : "Caixa no extrato"}</dt><dd className="[overflow-wrap:anywhere]">{money(position.cashMinor)}</dd></div>
          <div><dt className="text-sm text-muted-foreground">{position.totalMinor === null ? "Patrimônio conhecido (parcial)" : "Patrimônio na data"}</dt><dd className="[overflow-wrap:anywhere]">{money(position.knownTotalMinor)}</dd></div>
        </dl>
        {previous && <p className="text-sm text-muted-foreground">Comparação com {formatDate(previous.referenceOn)}. A variação considera apenas a carteira de longo prazo e inclui movimentações.</p>}
        <ul className="divide-y divide-border border-t">
          {categories.map(category => {
            const share = position.sharesInTenthsOfPercent[category];
            const change = position.changeByCategory[category];
            return <li key={category} className="grid gap-1 py-3 text-sm sm:grid-cols-[1fr_1fr_1.3fr] sm:gap-3">
              <span className="font-medium">{investmentCategoryLabels[category]}</span>
              <span className="tabular-nums [overflow-wrap:anywhere]">
                Longo prazo {money(position.byCategory[category])}
                {position.purpose?.reserveByCategory[category] && <span className="block">Reserva {money(position.purpose.reserveByCategory[category])}</span>}
                {share !== undefined && <span className="ml-2 text-muted-foreground">{formatShare.format(share / 1000)} {position.totalMinor === null ? "do valor informado" : "da carteira de longo prazo"}</span>}
              </span>
              {previous && <span className="text-muted-foreground [overflow-wrap:anywhere]">
                Anterior {money(previous.byCategory[category])}
                {change !== undefined && <span className="block">Variação {BigInt(change) > 0n ? "+" : ""}{money(change)}</span>}
              </span>}
            </li>;
          })}
        </ul>
      </>}
    </CardContent>
    {draft && <PositionDialog account={account} csrf={csrf ?? ""} history={history} correction={draft.correction} returnFocus={trigger}
      close={() => setDraft(null)} onSaved={date => {
        setDraft(null);
        setLoading(true);
        setHistory([]);
        setReferenceOn(date);
        refreshReport();
        setStatus(`Posição de ${formatDate(date)} salva.`);
        setRefresh(value => value + 1);
      }} />}
  </Card>;
}

function PositionDialog({ account, csrf, history, correction, returnFocus, close, onSaved }: {
  account: { accountId: string; name: string; openingDate: string };
  csrf: string;
  history: InvestmentPosition[];
  correction?: InvestmentPosition;
  returnFocus: React.RefObject<HTMLButtonElement | null>;
  close: () => void;
  onSaved: (date: string) => void;
}) {
  const { request } = useWorkspaceClient();
  const [opening, setOpening] = useState(!!correction?.usesOpeningCash);
  const purpose = correction?.purpose;
  const [principal, setPrincipal] = useState(purpose?.strategicNetPrincipalMinor !== undefined || purpose?.reserveNetPrincipalMinor !== undefined);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const pending = useRef<{ body: string; key: string } | null>(null);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setError("");
    const form = new FormData(event.currentTarget);
    const byCategory = Object.fromEntries(categories.flatMap(category => {
      const input = String(form.get(category) ?? "").trim();
      return input ? [[category, parseMajorToMinor(input)]] : [];
    }));
    const read = (name: string) => String(form.get(name) ?? "").trim();
    const gain = (name: string) => read(name) ? parseMajorToMinor(read(name)) : undefined;
    const reserveByCategory = Object.fromEntries(categories.flatMap(category => {
      const value = read("reserve-" + category);
      const minor = value ? parseMajorToMinor(value) : "0";
      return minor === "0" ? [] : [[category, minor]];
    }));
    const liquidity = Object.fromEntries(categories.flatMap(category => {
      const terms = read("terms-" + category);
      return terms ? [[category, terms]] : [];
    }));
    setBusy(true);
    const contracts = await loadContracts().catch(() => null);
    setBusy(false);
    if (!contracts) return setError("Não foi possível confirmar o registro. Tente novamente.");
    const parsed = contracts.investmentPositionInputSchema.safeParse({
      purpose: { reserveByCategory, liquidity, ...(principal
        ? { strategicNetPrincipalMinor: gain("strategicGain"), reserveNetPrincipalMinor: gain("reserveGain") }
        : { strategicGainMinor: gain("strategicGain"), reserveGainMinor: gain("reserveGain") }) },
      accountId: account.accountId,
      referenceOn: correction?.referenceOn ?? form.get("referenceOn"),
      ...(correction?.usesOpeningCash && { usesOpeningCash: opening }),
      cashMinor: parseMajorToMinor(String(form.get("cash") ?? "")),
      byCategory,
      ...(correction?.id ? { replacesId: correction.id } : {}),
    });
    if (!parsed.success) {
      setError("Confira a data e os valores. Use até duas casas decimais, sem separador de milhar. Valores aplicados devem ser zero ou positivos.");
      return;
    }
    const earlier = correction ?? history.find(row => row.referenceOn < parsed.data.referenceOn);
    if (Object.keys(earlier?.purpose?.reserveByCategory ?? {}).length && !Object.keys(reserveByCategory).length
      && !window.confirm("Esta posição ficará sem reserva de emergência. Confirmar?")) return;
    const body = JSON.stringify(parsed.data);
    if (pending.current?.body !== body) pending.current = { body, key: crypto.randomUUID() };
    setBusy(true);
    try {
      const response = await request(path, { method: "POST", body, headers: {
        "content-type": "application/json", ...(csrf && { "x-csrf-token": csrf }), "idempotency-key": pending.current.key,
      } });
      const result = contracts.createdIdResponseSchemaEnvelope.parse(await response.json());
      if (!result.ok) { setError(result.error.message); return; }
      onSaved(parsed.data.referenceOn);
    } catch {
      setError("Não foi possível confirmar o registro. Tente novamente.");
    } finally {
      setBusy(false);
    }
  }

  return <Dialog open onOpenChange={open => { if (!open && !busy) close(); }}>
    <DialogContent mobile="full" className="sm:max-w-lg" finalFocus={returnFocus} showCloseButton={!busy}>
      <DialogHeader>
        <DialogTitle>{correction ? "Corrigir posição" : "Registrar posição"}</DialogTitle>
        <DialogDescription className="[overflow-wrap:anywhere]">{account.name}. Use o extrato da data escolhida. Informe zero para saldo zerado e deixe em branco valores desconhecidos.</DialogDescription>
      </DialogHeader>
      <form className="grid gap-4" onSubmit={submit}>
        <fieldset disabled={busy} className="grid min-w-0 grid-cols-2 gap-3">
          <Field className="min-w-0"><FieldLabel htmlFor="position-date">Data de referência</FieldLabel>
            <Input id="position-date" name="referenceOn" type="date" required min={account.openingDate} max={todayCivil()} defaultValue={correction?.referenceOn ?? todayCivil()} readOnly={Boolean(correction)} />
          </Field>
          <Field className="min-w-0"><FieldLabel htmlFor="position-cash">{opening ? "Caixa inicial (R$)" : "Caixa no extrato (R$)"}</FieldLabel>
            <Input key={String(opening)} readOnly={opening} id="position-cash" name="cash" inputMode="decimal" required defaultValue={majorInputFromMinor(correction?.cashMinor ?? null)} />
          </Field>
          {correction?.usesOpeningCash && <label className="col-span-2 flex min-h-11 items-center gap-2">
            <input type="checkbox" checked={!opening} onChange={event => setOpening(!event.target.checked)} />
            Substituir a abertura por um extrato com caixa de fim do dia
          </label>}
          <h3 className="col-span-2 font-medium">Carteira de longo prazo</h3>
          <p className="col-span-2 text-muted-foreground">Exclua a reserva destes valores. Use zero nas classes sem saldo para calcular o patrimônio.</p>
          {categories.map(category => <Field key={category} className="min-w-0">
            <FieldLabel htmlFor={`position-${category}`}>{investmentCategoryLabels[category]} (R$)</FieldLabel>
            <Input id={`position-${category}`} name={category} inputMode="decimal" defaultValue={majorInputFromMinor(correction?.byCategory[category] ?? null)} />
          </Field>)}
          <h3 className="col-span-2 border-t pt-3 font-medium">Reserva de emergência</h3>
          <p className="col-span-2 text-muted-foreground">Informe a reserva à parte. Para reclassificar, retire o valor da carteira acima e registre-o aqui na mesma classe.</p>
          {categories.map(category => <fieldset key={category} className="col-span-2 grid min-w-0 grid-cols-2 gap-2">
            <legend className="sr-only">Reserva de emergência em {investmentCategoryLabels[category]}</legend>
            <Field className="min-w-0">
              <FieldLabel htmlFor={"reserve-" + category}>{investmentCategoryLabels[category]} (R$)</FieldLabel>
              <Input id={"reserve-" + category} name={"reserve-" + category} inputMode="decimal" placeholder="0,00" defaultValue={majorInputFromMinor(purpose?.reserveByCategory[category] ?? null)} />
            </Field>
            <Field className="min-w-0">
              <FieldLabel htmlFor={"terms-" + category}>Liquidez</FieldLabel>
              <Input id={"terms-" + category} name={"terms-" + category} placeholder="Ex. diária, D+1" maxLength={80} defaultValue={purpose?.liquidity?.[category]} />
            </Field>
          </fieldset>)}
          <label className="col-span-2 grid gap-2">Rentabilidade acumulada
            <NativeSelect className="w-full" value={principal ? "principal" : "gain"} onChange={event => setPrincipal(event.target.value === "principal")}>
              <option value="gain">Informar rendimento do extrato</option>
              <option value="principal">Calcular pelo principal líquido</option>
            </NativeSelect>
          </label>
          <p className="col-span-2 text-muted-foreground">{principal
            ? "Informe o principal líquido por finalidade em reais (aplicações menos retiradas, ajustado por reclassificações). Preencha todas as classes."
            : "Informe o rendimento em reais já incluído no saldo de cada finalidade."}</p>
          <label key={"strategic" + principal} className="grid gap-2">Longo prazo<Input name="strategicGain" inputMode="decimal" defaultValue={majorInputFromMinor((principal ? purpose?.strategicNetPrincipalMinor : purpose?.strategicGainMinor) ?? null)} /></label>
          <label key={"reserve" + principal} className="grid gap-2">Reserva<Input name="reserveGain" inputMode="decimal" defaultValue={majorInputFromMinor((principal ? purpose?.reserveNetPrincipalMinor : purpose?.reserveGainMinor) ?? null)} /></label>
        </fieldset>
        {error && <Alert variant="destructive" role="alert"><AlertDescription>{error}</AlertDescription></Alert>}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={close} disabled={busy}>Cancelar</Button>
          <Button type="submit" disabled={busy}>{busy ? "Salvando…" : "Salvar posição"}</Button>
        </DialogFooter>
      </form>
    </DialogContent>
  </Dialog>;
}
