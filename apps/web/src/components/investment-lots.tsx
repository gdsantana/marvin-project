"use client";

import { useWorkspaceClient, useWorkspaceMutation } from "./workspace-client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { assetCatalogSchema, assetInputSchema, createdIdResponseSchema, investmentCategorySchema, lotBookSchema,
  lotCommandSchema, lotEffectSchema, responseSchema, type InvestmentAsset, type InvestmentLot, type LotBook, type LotEffect } from "@finance/contracts";
import type { ZodType } from "zod";
import { Button } from "./ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "./ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "./ui/dialog";
import { Input } from "./ui/input";
import { NativeSelect } from "./ui/native-select";
import { formatCurrencyMinor, formatDate, majorInputFromMinor, parseMajorToMinor, todayCivil } from "./finance-format";
import { investmentCategoryLabels } from "./investment-categories";
import type { References } from "./workspace-types";

const names = { terms: "Corrigir condições", asset: "Cadastrar ativo", buy: "Registrar compra", opening: "Detalhar saldo anterior",
  valuation: "Atualizar avaliação", reclassify: "Reclassificar", payment: "Registrar pagamento", exit: "Vender ou resgatar" };
type Mode = keyof typeof names;
type Sources = Pick<References, "institutions" | "accounts">;
const money = (amount?: string) => amount === undefined ? "Sem avaliação" : formatCurrencyMinor(amount, "BRL");
const purposes = { strategic: "Carteira estratégica", reserve: "Reserva de emergência" };
const modes = { fixed: "Prefixado", cdi_percent: "% do CDI", cdi_plus: "CDI +", ipca_plus: "IPCA +" };

async function investmentRequest<T>(request: ReturnType<typeof useWorkspaceClient>["request"], path: string, schema: ZodType<T>, options: RequestInit) {
  const response = await request("/api/v1/investments/" + path, { cache: "no-store", ...options });
  const result = responseSchema(schema).parse(await response.json());
  if (!result.ok) throw new Error(result.error.message);
  return result.data;
}

export function InvestmentLots({ accountId, references, csrf, reloadToken, refreshReport }: {
  accountId: string; references: Sources; csrf?: string; reloadToken: number; refreshReport: () => void;
}) {
  const { request, canWrite } = useWorkspaceMutation(csrf);
  const [data, setData] = useState<{ assets: InvestmentAsset[]; book: LotBook }>();
  const [draft, setDraft] = useState<{ mode: Mode; lot?: InvestmentLot; book: LotBook }>();
  const [refresh, setRefresh] = useState(0);
  const [error, setError] = useState("");
  const [issuer, setIssuer] = useState("");
  const [maturity, setMaturity] = useState("");
  const [purpose, setPurpose] = useState("");
  const [assetClass, setAssetClass] = useState("");
  const [assetFilter, setAssetFilter] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    const options = { signal: controller.signal };
    Promise.all([investmentRequest(request, "assets", assetCatalogSchema, options), investmentRequest(request, "lots?accountId=" + encodeURIComponent(accountId), lotBookSchema, options)])
      .then(([assets, book]) => {
        if (controller.signal.aborted) return;
        setData({ assets, book });
        setError("");
      }).catch(() => { if (!controller.signal.aborted) setError("Não foi possível consultar os lotes."); });
    return () => controller.abort();
  }, [accountId, reloadToken, refresh, request]);

  const institution = (id?: string | null) => references.institutions.find(row => row.id === id)?.name;
  const broker = institution(references.accounts.find(row => row.id === accountId)?.institutionId);
  const assets = data?.assets ?? [];
  const book = data?.book;
  const remaining = book?.undisclosed.filter(row => row.amountMinor !== "0") ?? [];
  const lots = book?.lots.filter(lot => lot.quantity !== "0" && (!purpose || purpose === lot.purpose)
    && (!assetClass || assets.find(asset => asset.id === lot.assetId)?.category === assetClass)
    && (!issuer || assets.find(asset => asset.id === lot.assetId)?.issuerId === issuer)
    && (!maturity || (lot.terms && lot.terms.maturityOn <= maturity)) && (!assetFilter || lot.assetId === assetFilter)) ?? [];
  const button = (mode: Mode, lot?: InvestmentLot) => <Button type="button" variant={mode === "buy" ? "default" : "outline"}
    disabled={!book || !canWrite || !!error} onClick={() => book && setDraft({ mode, lot, book })}>{names[mode]}</Button>;
  return <Card className="min-w-0">
    <CardHeader>
      <CardTitle><h2>Ativos e compras</h2></CardTitle>
      <CardDescription>{broker} · Posição atual por lote. O valor informado permanece até o próximo reajuste.</CardDescription>
    </CardHeader>
    <CardContent className="grid min-w-0 gap-4 text-sm [overflow-wrap:anywhere]">
      {error && <p role="alert">{error} <Button variant="outline" onClick={() => setRefresh(n => n + 1)}>Tentar novamente</Button></p>}
      {!book && !error && <p role="status">Carregando lotes…</p>}
      {book && <>
        <div className="flex flex-wrap gap-2">{button("asset")}{assets.length > 0 && button("buy")}
          {!!remaining.length && assets.length > 0 && button("opening")}</div>
        {book.reconciliation && <p role="status">{BigInt(book.reconciliation.debitMinor) > 0n
          ? <>O caixa contábil excede o extrato de {formatDate(book.reconciliation.on)} em {money(book.reconciliation.debitMinor)}. Se esse valor já estava aplicado, confirme a conciliação ao detalhar o saldo anterior.</>
          : <>O caixa contábil está abaixo do extrato de {formatDate(book.reconciliation.on)}. Confira os lançamentos antes de iniciar os lotes.</>}</p>}
        {!!remaining.length && <div><h3 className="font-medium">Saldo sem detalhamento</h3>
          {remaining.map(row => <p key={row.category + row.purpose}>{purposes[row.purpose]} · {investmentCategoryLabels[row.category]} · {money(row.amountMinor)}</p>)}</div>}
        {book.version > 0 && <p className="text-muted-foreground">Desde {formatDate(book.history[0].on)}, os novos extratos agregados servem para conferência. Atualize os valores diretamente nos lotes.</p>}
        {book.lots.length > 0 && <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-5">
          <label>Finalidade<NativeSelect className="w-full" value={purpose} onChange={e => setPurpose(e.target.value)}>
            <option value="">Todas</option>{Object.entries(purposes).map(([id, name]) => <option key={id} value={id}>{name}</option>)}</NativeSelect></label>
          <label>Classe<NativeSelect className="w-full" value={assetClass} onChange={e => setAssetClass(e.target.value)}>
            <option value="">Todas</option>{investmentCategorySchema.options.map(key => <option key={key} value={key}>{investmentCategoryLabels[key]}</option>)}</NativeSelect></label>
          <label>Ativo<NativeSelect className="w-full" value={assetFilter} onChange={e => setAssetFilter(e.target.value)}>
            <option value="">Todos</option>{assets.map(asset => <option key={asset.id} value={asset.id}>{asset.name} · {asset.code ?? asset.id.slice(0, 8)}</option>)}</NativeSelect></label>
          <label>Emissor<NativeSelect className="w-full" value={issuer} onChange={e => setIssuer(e.target.value)}>
            <option value="">Todos</option>{references.institutions.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}</NativeSelect></label>
          <label>Vencimento até<Input type="date" value={maturity} onChange={e => setMaturity(e.target.value)} /></label>
        </div>}
        {!lots.length && <p className="text-muted-foreground">Nenhum lote aberto nesta seleção.</p>}
        {lots.map(lot => {
          const asset = assets.find(row => row.id === lot.assetId);
          if (!asset) return <p key={lot.id} role="alert">Catálogo desatualizado. <Button onClick={() => setRefresh(n => n + 1)}>Atualizar</Button></p>;
          const terms = lot.terms;
          return <article key={lot.id} className="grid min-w-0 gap-3 border-t pt-4">
            <div className="flex flex-wrap justify-between gap-2">
              <div><h3 className="font-medium">{asset.name} · {institution(asset.issuerId) ?? asset.type}</h3>
                <p className="text-muted-foreground">{purposes[lot.purpose]} · {investmentCategoryLabels[asset.category]} · {formatDate(lot.contractedOn)} · {lot.id.slice(0, 8)}</p></div>
              <strong className="font-mono text-base">{money(lot.valueMinor)}</strong>
            </div>
            <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              {[["Quantidade", lot.quantity.replace(".", ",")], ["Custo restante", money(lot.costMinor)], ["Liquidez", lot.liquidity],
                ["Último valor", formatDate(lot.valueOn)], ["Na curva", money(lot.curve?.valueMinor)], ["Mercado", money(lot.market?.valueMinor)],
                ["Não realizado", money(lot.unrealizedMinor)], ["Realizado líquido", money(lot.realizedMinor)]].map(([label, value]) =>
                <div key={label}><dt className="text-muted-foreground">{label}</dt><dd>{value}</dd></div>)}
            </dl>
            {terms && <p>{terms.mode === "cdi_percent" ? terms.rate + "% do CDI" : modes[terms.mode] + " " + terms.rate + "% a.a."} · Vence em {formatDate(terms.maturityOn)}</p>}
            <details><summary className="cursor-pointer py-2 font-medium">Condições e avaliações</summary>
              <p>{[asset.type, asset.code, asset.series, asset.coupon].filter(Boolean).join(" · ")}</p>
              {terms && <><p>Início {formatDate(terms.startsOn)} · {terms.convention} · {terms.payments}</p>
                {terms.lockUntil && <p>Carência até {formatDate(terms.lockUntil)}</p>}
                {terms.contract && <p>{terms.contract}</p>}
                {terms.fixedReturnMinor && <p>Rendimento fixo contratado {money(terms.fixedReturnMinor)}</p>}
                {terms.projection && <p>Projeção {money(terms.projection.amountMinor)} · {terms.projection.source} · {formatDate(terms.projection.on)} · {terms.projection.assumptions}</p>}</>}
              <p>Principal restante {money(lot.principalMinor)}</p>
              <p>Juros brutos recebidos {money(lot.interestMinor)}</p>
              {([lot.market, lot.curve]).map((quote, index) => quote && <p key={index}>{index ? "Curva" : "Mercado"} · {formatDate(quote.on)} · {quote.reference} · {quote.net ? "Líquido" : "Bruto"} · {quote.executable ? "Oferta" : "Indicativo"} {quote.rate && "· " + quote.rate + "%"}</p>)}
            </details>
            <div className="flex flex-wrap gap-2">{button("valuation", lot)}{button("payment", lot)}{button("exit", lot)}{button("reclassify", lot)}{terms && button("terms", lot)}</div>
          </article>;
        })}
        {book.history.length > 0 && <details><summary className="cursor-pointer py-2 font-medium">Histórico de operações</summary>
          {[...book.history].reverse().map(event => <div key={event.id} className="border-t py-2">
            {formatDate(event.on)} · {names[event.action.kind]} · {event.reference} · {event.source}
            <p>Caixa {money(event.effect.cashMinor)} · Resultado {money(event.effect.realizedMinor)}</p>
          </div>)}</details>}
      </>}
    </CardContent>
    {draft && <LotDialog {...draft} assets={assets} accountId={accountId} references={references} csrf={csrf ?? ""}
      close={() => setDraft(undefined)} saved={() => { setDraft(undefined); setRefresh(n => n + 1); refreshReport(); }} />}
  </Card>;
}

function LotDialog({ accountId, assets, references, mode, lot, book, csrf, close, saved }: {
  accountId: string; assets: InvestmentAsset[]; references: Sources; mode: Mode; lot?: InvestmentLot; book: LotBook;
  csrf: string; close: () => void; saved: () => void;
}) {
  const [assetId, setAssetId] = useState(lot?.assetId ?? "");
  const [basis, setBasis] = useState("manual");
  const [category, setCategory] = useState("fixed_income");
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<{ body: string; effect: LotEffect }>();
  const [error, setError] = useState("");
  const pending = useRef<{ body: string; key: string } | null>(null);
  const selected = assets.find(row => row.id === assetId);
  const fixed = selected?.category === "fixed_income";
  const original = lot?.terms;
  const acquisition = mode === "buy" || mode === "opening";
  const exitLots = book.lots.filter(row => row.assetId === assetId && row.quantity !== "0");
  const today = todayCivil();
  const { request } = useWorkspaceClient();
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setError("");
    const form = new FormData(event.currentTarget);
    const text = (key: string) => String(form.get(key) ?? "").trim();
    const moneyInput = (key: string) => text(key) ? parseMajorToMinor(text(key)) : undefined;
    const decimal = (key: string) => text(key).replace(",", ".") || undefined;
    const checked = (key: string) => form.has(key);
    const charges = { grossMinor: moneyInput("gross"), feeMinor: moneyInput("fee"), taxMinor: moneyInput("tax"), tradedOn: text("tradedOn") };
    const lotId = lot?.id;
    const funding = text("funding");
    const terms = fixed ? { mode: text("rateMode"), rate: decimal("rate"), convention: text("convention"), startsOn: text("startsOn"),
        maturityOn: text("maturityOn"), lockUntil: text("lockUntil") || undefined, payments: text("payments"), contract: text("contract") || undefined,
        fixedReturnMinor: moneyInput("fixedReturn"), projection: ["estimate","estimatedOn","provider","assumptions"].some(key => text(key)) ?
          { amountMinor: moneyInput("estimate"), on: text("estimatedOn"), source: text("provider"), assumptions: text("assumptions") } : undefined } : undefined;
    const action = acquisition ? {
      kind: mode, assetId, basePositionId: book.basePositionId,
      ...(mode === "opening" && checked("reconcile") && { reconcileDebitMinor: book.reconciliation?.debitMinor }),
      purpose: text("purpose"), quantity: decimal("quantity"), contractedOn: text("contractedOn"),
      amountMinor: moneyInput("amount"), unitPrice: decimal("price"), feeMinor: charges.feeMinor, valueMinor: moneyInput("value"),
      liquidity: text("liquidity"), immediate: checked("immediate"),
      ...(funding.startsWith("bank:") ? { bankId: funding.slice(5) } : funding.startsWith("link:") ? { transferId: funding.slice(5) } : {}),
      terms,
    } : mode === "terms" ? { kind: mode, lotId, terms, liquidity: text("liquidity"), immediate: checked("immediate"), reason: text("reason") }
      : mode === "valuation" ? {
      kind: mode, lotId, basis: text("basis"), valueMinor: moneyInput("value"), unitPrice: decimal("price"), rate: decimal("rate"),
      useForWealth: basis === "manual" || checked("useForWealth"), net: checked("net"), executable: checked("executable"),
    } : mode === "reclassify" ? { kind: mode, lotId, quantity: decimal("quantity"), purpose: text("purpose") }
      : mode === "payment" ? { kind: mode, lotId, ...charges, principalMinor: moneyInput("principal"), balanceAfterMinor: moneyInput("balanceAfter") }
      : { kind: mode, ...charges, reason: text("reason"), lots: exitLots.filter(row => text("units-" + row.id) || text("gross-" + row.id))
        .map(row => ({ lotId: row.id, quantity: decimal("units-" + row.id), grossMinor: moneyInput("gross-" + row.id) })) };
    const parsed = mode === "asset" ? assetInputSchema.safeParse({
      category, name: text("name"), type: text("type"), issuerId: text("issuerId") || undefined,
      code: text("code") || undefined, series: text("series") || undefined, coupon: text("coupon") || undefined,
    }) : lotCommandSchema.safeParse({ accountId, on: text("on"), version: book.version, reference: text("reference"), action });
    if (!parsed.success) return setError("Confira os campos. Use até dois decimais para reais, oito para taxas, preços e quantidades. Preencha a projeção completa ou deixe-a vazia.");
    const body = JSON.stringify(parsed.data);
    const headers = { "content-type": "application/json", ...(csrf && { "x-csrf-token": csrf }) };
    setBusy(true);
    try {
      if (mode !== "asset" && preview?.body !== body) {
        const effect = await investmentRequest(request, "lots/preview", lotEffectSchema, { method: "POST", body, headers });
        setPreview({ body, effect });
        return;
      }
      if (pending.current?.body !== body) pending.current = { body, key: crypto.randomUUID() };
      await investmentRequest(request, mode === "asset" ? "assets" : "lots", createdIdResponseSchema, {
        method: "POST", body, headers: { ...headers, "idempotency-key": pending.current.key },
      });
      saved();
    } catch (cause) {
      setError(cause instanceof Error && cause.name === "Error" ? cause.message : "Não foi possível confirmar a operação. Tente novamente.");
    } finally { setBusy(false); }
  }
  const field = (name: string, label: string, type: "text" | "date" | "decimal" = "text", required = true, value?: string) =>
    <label className="grid min-w-0 content-end gap-1">{label}
      <Input name={name} type={type === "date" ? "date" : "text"} inputMode={type === "decimal" ? "decimal" : undefined}
        required={required} defaultValue={value} maxLength={160} /></label>;
  const check = (name: string, label: string) => <label className="flex min-h-11 items-center gap-2"><input type="checkbox" name={name} defaultChecked={name === "immediate" && !!lot?.immediate} />{label}</label>;
  return <Dialog open onOpenChange={open => { if (!open && !busy) close(); }}>
    <DialogContent className="sm:max-w-2xl" showCloseButton={!busy}>
      <DialogHeader><DialogTitle>{names[mode]}</DialogTitle>
        <DialogDescription>{lot ? selected?.name + " · " + formatDate(lot.contractedOn) + " · " + lot.quantity + " unidades" :
          mode === "asset" ? "Confira a emissão antes de criar um novo ativo." : "Valores em reais. Use vírgula para decimais, sem separador de milhar."}</DialogDescription>
      </DialogHeader>
      <form className="grid min-w-0 gap-4" onSubmit={submit} onChange={() => { setError(""); setPreview(undefined); }}>
        <fieldset disabled={busy} className="grid min-w-0 items-end gap-3 sm:grid-cols-2">
          {mode === "asset" ? <>
            {field("name", "Nome do ativo")}
            <label>Classe<NativeSelect className="w-full" value={category} onChange={e => setCategory(e.target.value)}>
              {investmentCategorySchema.options.map(key => <option key={key} value={key}>{investmentCategoryLabels[key]}</option>)}</NativeSelect></label>
            {field("type", "Tipo (CDB, LCI, LCA, ação…)")}
            <label>Emissor<NativeSelect name="issuerId" className="w-full" required={category === "fixed_income"}>
              <option value="">Selecione a instituição</option>
              {references.institutions.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}</NativeSelect></label>
            {field("code", "Código ou ISIN", "text", false)}{field("series", "Série", "text", false)}
            {field("coupon", "Cupom da emissão", "text", false)}
            <p className="text-muted-foreground">Cadastre emissores em Configurações → Instituição.</p>
          </> : <>
            {field("on", mode === "terms" || mode === "valuation" || mode === "opening" || mode === "reclassify" ? "Data de referência" : "Liquidação", "date", true, today)}
            {field("reference", "Fonte ou documento")}
            {acquisition && <>
              <label className="sm:col-span-2">Ativo<NativeSelect required value={assetId} className="w-full" onChange={e => setAssetId(e.target.value)}>
                <option value="">Selecione o ativo</option>
                {assets.map(row => <option key={row.id} value={row.id}>{[row.name, row.type, references.institutions.find(i => i.id === row.issuerId)?.name, row.series, row.code ?? row.id.slice(0, 8)].filter(Boolean).join(" · ")}</option>)}
              </NativeSelect></label>
              {mode === "buy" ? <label className="sm:col-span-2">Origem do dinheiro<NativeSelect name="funding" className="w-full">
                <option value="">Caixa disponível · {money(book.cashMinor)}</option>
                {book.transfers.map(row => <option key={row.id} value={"link:" + row.id}>Vincular transferência · {formatDate(row.on)} · {money(row.availableMinor)} · {row.id.slice(0, 8)}</option>)}
                {references.accounts.filter(row => !row.isArchived && ["checking","savings"].includes(row.type)).map(row =>
                  <option key={row.id} value={"bank:" + row.id}>Nova transferência · {row.name} · {row.id.slice(0, 8)}</option>)}
              </NativeSelect></label> : <div className="sm:col-span-2">
                <p>O valor atual será retirado do saldo agregado da mesma classe e finalidade.</p>
                {book.reconciliation && BigInt(book.reconciliation.debitMinor) > 0n && <label className="flex min-h-11 items-center gap-2">
                  <input type="checkbox" required name="reconcile" />
                  Confirmo que {money(book.reconciliation.debitMinor)} já estavam aplicados no extrato de {formatDate(book.reconciliation.on)}.
                  Debitar essa diferença do caixa da corretora uma única vez para toda a conta.
                </label>}
              </div>}
              {field("contractedOn", "Contratação", "date", true, today)}
              {field("amount", "Aplicação bruta (R$)", "decimal")}
              {field("fee", "Custos de aquisição (R$)", "decimal", true, "0")}
              {field("price", "Preço unitário (opcional)", "decimal", false)}
              {field("value", mode === "opening" ? "Valor atual (R$)" : "Valor atual (padrão = bruto)", "decimal", mode === "opening")}
            </>}
            {(acquisition || mode === "terms") && <>
              {mode === "terms" && field("reason", "Motivo da correção")}
              {field("liquidity", "Liquidez", "text", true, lot?.liquidity)}
              {check("immediate", "Disponibilidade imediata confirmada")}
              {fixed && <>
                <h3 className="border-t pt-3 font-medium sm:col-span-2">Condições desta compra</h3>
                <label>Remuneração<NativeSelect required name="rateMode" className="w-full" defaultValue={original?.mode}><option value="">Selecione</option>
                  {Object.entries(modes).map(([id, label]) => <option key={id} value={id}>{label}</option>)}</NativeSelect></label>
                {field("rate", "Taxa contratada (%)", "decimal", true, original?.rate)}
                {field("startsOn", "Início da remuneração", "date", true, original?.startsOn)}{field("maturityOn", "Vencimento", "date", true, original?.maturityOn)}
                {field("convention", "Base e capitalização", "text", true, original?.convention)}{field("payments", "Cronograma de pagamentos", "text", true, original?.payments)}
                {field("lockUntil", "Carência até", "date", false, original?.lockUntil)}{field("fixedReturn", "Rendimento fixo previsto em contrato (R$)", "decimal", false, majorInputFromMinor(original?.fixedReturnMinor ?? null))}
                {field("contract", "Texto da contratação", "text", false, original?.contract)}
                <details className="sm:col-span-2"><summary className="cursor-pointer py-2">Projeção da corretora (opcional)</summary>
                  <div className="grid gap-2 sm:grid-cols-2">{field("estimate", "Valor projetado (R$)", "decimal", false, majorInputFromMinor(original?.projection?.amountMinor ?? null))}
                    {field("estimatedOn", "Data da projeção", "date", false, original?.projection?.on)}{field("provider", "Fonte da projeção", "text", false, original?.projection?.source)}{field("assumptions", "Premissas", "text", false, original?.projection?.assumptions)}</div>
                </details>
              </>}
            </>}
            {(acquisition || mode === "reclassify") && <>
              {acquisition && <p className="text-muted-foreground sm:col-span-2">Para uma aplicação inteira sem cotas, informe 1 e use frações nas saídas parciais.</p>}
              {field("quantity", "Quantidade", "decimal", true, lot?.quantity.replace(".", ","))}
              <label>Finalidade<NativeSelect name="purpose" required className="w-full">
                <option value="">Selecione</option>{Object.entries(purposes).filter(([id]) => id !== lot?.purpose).map(([id,name]) => <option key={id} value={id}>{name}</option>)}
              </NativeSelect></label>
            </>}
            {mode === "valuation" && <>
              <label>Referência<NativeSelect name="basis" className="w-full" value={basis} onChange={e => setBasis(e.target.value)}><option value="manual">Reajuste manual</option><option value="market">Mercado</option><option value="curve">Curva</option></NativeSelect></label>
              {field("rate", "Taxa observada (%)", "decimal", false)}
              {field("value", "Valor total (R$)", "decimal", false)}{field("price", "Ou preço unitário (R$)", "decimal", false)}
              {basis === "manual" ? <p>O reajuste atualiza o patrimônio.</p> : check("useForWealth", "Usar este valor no patrimônio")}{check("net", "Valor líquido")}{check("executable", "Oferta executável")}
            </>}
            {(mode === "exit" || mode === "payment") && <>
              {field("tradedOn", "Data da operação", "date", true, today)}
              {field("gross", "Total bruto (R$)", "decimal")}
              {field("fee", "Taxas (R$)", "decimal", true, "0")}{field("tax", "Impostos (R$)", "decimal", true, "0")}
              {mode === "payment" ? <>
                <p className="sm:col-span-2">Para devolver todo o principal, use Vender ou resgatar.</p>
                {field("principal", "Principal amortizado (R$)", "decimal", true, "0")}
                {field("balanceAfter", "Saldo do lote após pagamento (R$)", "decimal")}
              </> : <>
                <label>Tipo de saída<NativeSelect className="w-full" name="reason"><option value="sale">Venda a mercado</option><option value="redemption">Resgate</option><option value="maturity">Vencimento</option></NativeSelect></label>
                <p>Preencha somente os lotes escolhidos. A soma dos valores deve corresponder ao total bruto.</p>
                {exitLots.map(row => <fieldset className="grid min-w-0 grid-cols-2 gap-2 sm:col-span-2" key={row.id}>
                  <legend>{formatDate(row.contractedOn)} · {purposes[row.purpose]} · {row.quantity} unidades · {row.id.slice(0, 8)}</legend>
                  {field("units-" + row.id, "Quantidade", "decimal", false)}
                  {field("gross-" + row.id, "Bruto do lote (R$)", "decimal", false)}
                </fieldset>)}
              </>}
            </>}
          </>}
        </fieldset>
        {error && <p role="alert" className="text-destructive">{error}</p>}
        {preview && <div role="status" className="grid gap-1 rounded-lg bg-muted p-3">
          {!book.version && <p>A primeira operação fixa a data de corte. Novos extratos servirão apenas para conferência.</p>}
          {mode === "opening" && book.reconciliation && <p>Conciliação do caixa da conta · Débito de {money(book.reconciliation.debitMinor)} sem novo aporte.</p>}
          <p>Transferência bancária {money(preview.effect.contributionMinor)} · Movimento da operação {money(preview.effect.cashMinor)}</p>
          <p>Custo liberado {money(preview.effect.releasedMinor)} · Resultado líquido {money(preview.effect.realizedMinor)}</p>
          {preview.effect.allocations.map(row => <p key={row.lotId}>Lote {row.lotId.slice(0, 8)} · Custo {money(row.costMinor)} · Líquido {money(row.netMinor)}</p>)}
        </div>}
        <DialogFooter>
          <Button variant="outline" type="button" disabled={busy} onClick={close}>Cancelar</Button>
          <Button type="submit" disabled={busy}>{mode === "asset" ? names.asset : preview ? "Confirmar operação" : "Revisar operação"}</Button>
        </DialogFooter>
      </form>
    </DialogContent>
  </Dialog>;
}
