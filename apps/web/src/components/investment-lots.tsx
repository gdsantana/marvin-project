"use client";

import { useWorkspaceClient, useWorkspaceMutation } from "./workspace-client";

import { Tabs } from "@base-ui/react/tabs";
import { ChevronDownIcon, PlusIcon, SlidersHorizontalIcon } from "lucide-react";
import { Fragment, type ReactNode, useEffect, useLayoutEffect, useRef, useState, type FormEvent } from "react";
import type { InvestmentSummary, InvestmentAsset, InvestmentLot, LotBook, LotEffect } from "@finance/contracts";
import { investmentCategories } from "@finance/contracts/panel";
import type { ZodType } from "zod";
import { loadContracts, readAnswer } from "@/lib/contract-schemas";
import { investmentAssetsPath, investmentLotsPath } from "./workspace-queries";
import { SegmentedControl } from "./ui/segmented-control";
import { Button } from "./ui/button";
import { Card } from "./ui/card";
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
const purposes = { strategic: "Carteira de longo prazo", reserve: "Reserva de emergência" };
const modes = { fixed: "Prefixado", cdi_percent: "% do CDI", cdi_plus: "CDI +", ipca_plus: "IPCA +" };

async function investmentRequest<T>(request: ReturnType<typeof useWorkspaceClient>["request"], path: string, schema: (contracts: Awaited<ReturnType<typeof loadContracts>>) => ZodType<T>, options: RequestInit) {
  const response = await request(path, { cache: "no-store", ...options });
  const result = await readAnswer(response, contracts => contracts.responseSchema(schema(contracts)));
  if (!result.ok) throw new Error(result.error.message);
  return result.data;
}

type Accounts = InvestmentSummary["accounts"];
type LoadedLots = { assets: InvestmentAsset[]; books: Map<string, LotBook> };

function useLotBooks(accounts: Accounts, reloadToken: number) {
  const { request, initial, takeInitial } = useWorkspaceClient();
  const [data, setData] = useState<LoadedLots | undefined>(() => {
    const assets = initial?.(investmentAssetsPath) as { data: InvestmentAsset[] } | undefined;
    const books = accounts.map(({ accountId }) => [accountId, initial?.(investmentLotsPath(accountId)) as { data: LotBook } | undefined] as const);
    return assets && books.every(([, book]) => book) ? { assets: assets.data, books: new Map(books.map(([id, book]) => [id, book!.data])) } : undefined;
  });
  const [refresh, setRefresh] = useState(0);
  const [error, setError] = useState(false);
  const ids = accounts.map(account => account.accountId).join(",");
  useEffect(() => {
    const taken = [investmentAssetsPath, ...ids.split(",").map(investmentLotsPath)].map(path => takeInitial?.(path));
    if (taken.every(Boolean)) return;
    const controller = new AbortController();
    const options = { signal: controller.signal };
    async function load() {
      const [assets, entries] = await Promise.all([
        investmentRequest(request, investmentAssetsPath, contracts => contracts.assetCatalogSchema, options),
        Promise.all(ids.split(",").map(async id => [id,
          await investmentRequest(request, investmentLotsPath(id), contracts => contracts.lotBookSchema, options)] as const)),
      ]);
      if (!controller.signal.aborted) {
        setData({ assets, books: new Map(entries) });
        setError(false);
      }
    }
    void load().catch(() => { if (!controller.signal.aborted) setError(true); });
    return () => controller.abort();
  }, [ids, reloadToken, refresh, request]);
  return { data, error, retry: () => setRefresh(n => n + 1) };
}

function OperationHistory({ accounts, books, from, to }: { accounts: Accounts; books: LoadedLots["books"]; from: string; to: string }) {
  const events = accounts.flatMap(account => (books.get(account.accountId)?.history ?? [])
    .map(event => ({ event, name: account.name }))).reverse().sort((a, b) => b.event.on.localeCompare(a.event.on));
  const period = events.filter(({ event }) => event.on >= from && event.on <= to);
  function list(rows: typeof events) {
    return <ul className="divide-y">{rows.map(({ event, name }) => <li key={event.id} className="grid gap-1 py-3">
      <div className="flex flex-wrap justify-between gap-2 font-medium">
        <span>{formatDate(event.on)} · {names[event.action.kind]}</span>
        <span className="tabular-nums">Caixa {money(event.effect.cashMinor)} · Resultado {money(event.effect.realizedMinor)}</span>
      </div>
      <p className="text-muted-foreground">{name} · {event.reference} · {event.source}</p>
    </li>)}</ul>;
  }
  return <section className="mt-5 border-t pt-4">
    <h3 className="font-medium">Histórico de operações do período</h3>
    {period.length ? list(period) : <p className="mt-2 text-muted-foreground">Nenhuma operação de lote no período.</p>}
    {period.length < events.length && <details><summary className="cursor-pointer py-3">Todas as operações</summary>{list(events)}</details>}
  </section>;
}

function useTabBody(tab: string) {
  const body = useRef<HTMLDivElement>(null);
  const previousHeight = useRef<number | null>(null);
  useLayoutEffect(() => {
    const element = body.current;
    const from = previousHeight.current;
    previousHeight.current = null;
    if (!element || from === null || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const to = element.offsetHeight;
    if (from === to) return;
    const animation = element.animate([{ height: from + "px" }, { height: to + "px" }], { duration: 200, easing: "ease-out" });
    return () => animation.cancel();
  }, [tab]);
  return { body, measure: () => { previousHeight.current = body.current?.getBoundingClientRect().height ?? null; } };
}

const panelMotion = "data-ending-style:hidden motion-safe:transition-[opacity,translate] motion-safe:duration-200 motion-safe:ease-out data-starting-style:opacity-0 data-starting-style:translate-y-1";

export function InvestmentLots({ accounts, references, csrf, reloadToken, refreshReport, movements, history, from, to, tab, setTab }: {
  accounts: Accounts; references: Sources; csrf?: string; reloadToken: number; refreshReport: () => void;
  tab: string; setTab: (tab: string) => void;
  movements: ReactNode; history: ReactNode; from: string; to: string;
}) {
  const { body, measure } = useTabBody(tab);
  const { canWrite } = useWorkspaceMutation(csrf);
  const { data, error, retry } = useLotBooks(accounts, reloadToken);
  const [draft, setDraft] = useState<{ accountId: string; mode: Mode; lot?: InvestmentLot; book: LotBook }>();
  const [expanded, setExpanded] = useState<string[]>([]);
  const [issuer, setIssuer] = useState("");
  const [maturity, setMaturity] = useState("");
  const [purpose, setPurpose] = useState("");
  const [assetClass, setAssetClass] = useState("");
  const [assetFilter, setAssetFilter] = useState("");
  const [showFilters, setShowFilters] = useState(false);
  const filterCount = [purpose, assetClass, assetFilter, issuer, maturity].filter(Boolean).length;
  const institution = (id?: string | null) => references.institutions.find(row => row.id === id)?.name;
  const assets = data?.assets ?? [];
  const catalog = new Map(assets.map(asset => [asset.id, asset]));
  const missingAssets = accounts.some(account => data?.books.get(account.accountId)?.lots.some(lot => !catalog.has(lot.assetId)));
  const hasLots = accounts.some(account => data?.books.get(account.accountId)?.lots.length);
  const single = accounts.length === 1 ? accounts[0] : undefined;
  const button = (accountId: string, mode: Mode, lot?: InvestmentLot) => {
    const book = data?.books.get(accountId);
    return <Button type="button" variant={mode === "buy" ? "default" : "outline"}
      disabled={!book || !canWrite || error} onClick={() => book && setDraft({ accountId, mode, lot, book })}>
      {mode === "asset" && <PlusIcon aria-hidden />}{names[mode]}
    </Button>;
  };
  function tradeActions(id: string) {
    return assets.length > 0 && <>
      {button(id, "buy")}
      {data?.books.get(id)?.undisclosed.some(row => row.amountMinor !== "0") && button(id, "opening")}
    </>;
  }
  function renderLot(lot: InvestmentLot, accountId: string) {
    const asset = catalog.get(lot.assetId);
    if (!asset) return null;
    const terms = lot.terms;
    return <article key={lot.id} className="grid min-w-0 gap-3 border-t pt-4">
      <div className="flex flex-wrap justify-between gap-2">
        <div><h3 className="font-medium">{asset.name} · {institution(asset.issuerId) ?? asset.type}</h3>
          <p className="text-muted-foreground">{purposes[lot.purpose]} · {investmentCategoryLabels[asset.category]} · {formatDate(lot.contractedOn)} · {lot.id.slice(0, 8)}</p></div>
        <strong className="text-base">{money(lot.valueMinor)}</strong>
      </div>
      <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {[["Quantidade", lot.quantity.replace(".", ",")], ["Custo restante", money(lot.costMinor)], ["Liquidez", lot.liquidity],
          ["Último valor", formatDate(lot.valueOn)], ["Na curva", money(lot.curve?.valueMinor)], ["Mercado", money(lot.market?.valueMinor)],
          ["Não realizado", money(lot.unrealizedMinor)], ["Realizado líquido", money(lot.realizedMinor)]].map(([label, value]) =>
          <div key={label}><dt className="text-muted-foreground">{label}</dt><dd>{value}</dd></div>)}
      </dl>
      {terms && <p>{terms.mode === "cdi_percent" ? terms.rate + "% do CDI" : modes[terms.mode] + " " + terms.rate + "% a.a."} · Vence em {formatDate(terms.maturityOn)}</p>}
      <details><summary className="cursor-pointer py-3 font-medium">Condições e avaliações</summary>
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
      <div className="flex flex-wrap gap-2">{button(accountId, "valuation", lot)}{button(accountId, "payment", lot)}{button(accountId, "exit", lot)}{button(accountId, "reclassify", lot)}{terms && button(accountId, "terms", lot)}</div>
    </article>;
  }
  const historical = to < todayCivil();
  const rows = accounts.flatMap(account => {
    const book = data?.books.get(account.accountId);
    return investmentCategories.flatMap(category => {
      const { strategic, reserve, incomplete } = account.portfolio;
      const main = strategic.byCategory[category];
      const saved = reserve.byCategory[category];
      const total = BigInt(main ?? 0) + BigInt(saved ?? 0);
      const lots = (book?.lots ?? []).filter(lot => {
        const asset = catalog.get(lot.assetId);
        return lot.quantity !== "0" && asset?.category === category && (!purpose || purpose === lot.purpose)
          && (!issuer || asset.issuerId === issuer) && (!maturity || (lot.terms && lot.terms.maturityOn <= maturity))
          && (!assetFilter || lot.assetId === assetFilter);
      });
      const remaining = book?.undisclosed.filter(item => item.category === category && item.amountMinor !== "0") ?? [];
      if ((assetClass && assetClass !== category) || ((purpose || issuer || maturity || assetFilter) && !lots.length)) return [];
      if (!total && (historical || (!lots.length && !remaining.length))) return [];
      return [{ id: account.accountId + category, account, category, main, saved, total, incomplete, lots, remaining }];
    });
  });
  const status = error ? <p role="alert">Não foi possível consultar os lotes. <Button variant="outline" onClick={retry}>Tentar novamente</Button></p>
    : !data ? <p role="status">Carregando lotes…</p> : null;
  return <Card className="@container min-w-0 gap-0 px-5 pt-2 pb-4 [overflow-wrap:anywhere]">
    <Tabs.Root value={tab} onValueChange={value => { measure(); setTab(String(value)); }}>
      <div className="flex h-12 items-center justify-between gap-3 border-b">
        <SegmentedControl tabs label="Investimentos" className="w-full @xl:w-auto" value={tab}
          items={[
            { value: "positions", label: "Posições" },
            { value: "movements", label: "Movimentações" },
            { value: "history", label: "Histórico" },
          ]} />
        {tab === "positions" && <div className="hidden @xl:block">{button(accounts[0].accountId, "asset")}</div>}
      </div>
      <div ref={body} className="overflow-clip [overflow-clip-margin:5px]">
        <Tabs.Panel value="positions" keepMounted className={panelMotion}>
          <div className="flex flex-wrap gap-2 [&>button]:my-2">
            <div className="my-2 @xl:hidden">{button(accounts[0].accountId, "asset")}</div>
            {single && tradeActions(single.accountId)}
          </div>
          {status}
          {missingAssets && <p role="alert">Catálogo desatualizado. <Button onClick={retry}>Atualizar</Button></p>}
          {accounts.map(({ accountId, name }) => {
            const book = data?.books.get(accountId);
            if (!book || (!book.version && !book.reconciliation)) return null;
            return <div key={accountId} className="my-3 text-muted-foreground">
              {!single && <strong>{name}</strong>}
              {book.reconciliation && <p role="status">{BigInt(book.reconciliation.debitMinor) > 0n
                ? <>O caixa contábil excede o extrato de {formatDate(book.reconciliation.on)} em {money(book.reconciliation.debitMinor)}. Se esse valor já estava aplicado, confirme a conciliação ao detalhar o saldo anterior.</>
                : <>O caixa contábil está abaixo do extrato de {formatDate(book.reconciliation.on)}. Confira os lançamentos antes de iniciar os lotes.</>}</p>}
              {book.version > 0 && <p>Desde {formatDate(book.history[0].on)}, os novos extratos agregados servem para conferência. Atualize os valores diretamente nos lotes.</p>}
            </div>;
          })}
          {hasLots && <Button variant={filterCount ? "secondary" : "outline"} className="mb-3 @lg:hidden" aria-expanded={showFilters} aria-controls="lot-filters" onClick={() => setShowFilters(!showFilters)}>
            <SlidersHorizontalIcon aria-hidden="true" />Filtros{filterCount > 0 && <span className="text-[10px] tabular-nums">{filterCount}</span>}
          </Button>}
          {hasLots && <div id="lot-filters" className={`${showFilters ? "grid" : "hidden @lg:grid"} gap-2 mb-3 [&>label]:grid [&>label]:gap-1 @lg:grid-cols-2 @4xl:grid-cols-5 [&>label]:min-w-0`}>
            <p className="col-span-full text-muted-foreground">Os filtros selecionam lotes atuais. Os totais são da classe inteira na data do relatório.</p>
            <label>Finalidade<NativeSelect className="w-full" value={purpose} onChange={e => setPurpose(e.target.value)}>
              <option value="">Todas</option>{Object.entries(purposes).map(([id, name]) => <option key={id} value={id}>{name}</option>)}</NativeSelect></label>
            <label>Classe<NativeSelect className="w-full" value={assetClass} onChange={e => setAssetClass(e.target.value)}>
              <option value="">Todas</option>{investmentCategories.map(key => <option key={key} value={key}>{investmentCategoryLabels[key]}</option>)}</NativeSelect></label>
            <label>Ativo<NativeSelect className="w-full" value={assetFilter} onChange={e => setAssetFilter(e.target.value)}>
              <option value="">Todos</option>{assets.map(asset => <option key={asset.id} value={asset.id}>{asset.name} · {asset.code ?? asset.id.slice(0, 8)}</option>)}</NativeSelect></label>
            <label>Emissor<NativeSelect className="w-full" value={issuer} onChange={e => setIssuer(e.target.value)}>
              <option value="">Todos</option>{references.institutions.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}</NativeSelect></label>
            <label>Vencimento até<Input type="date" value={maturity} onChange={e => setMaturity(e.target.value)} /></label>
          </div>}
          {!single && assets.length > 0 && <p className="py-3 text-muted-foreground">Selecione uma conta no cabeçalho para registrar compras ou detalhar o saldo anterior.</p>}
          {rows.length ? <table className="block w-full table-fixed text-left tabular-nums @3xl:table">
            <caption className="sr-only">Posições em {formatDate(to)} por classe e conta</caption>
            <thead className="hidden text-muted-foreground @3xl:table-header-group">
              <tr className="border-b [&>th]:py-3 [&>th]:pr-2 [&>th]:font-medium">
                <th className="w-[25%]">Classe</th><th>Conta</th><th className="w-[22%]">Longo prazo</th><th>Reserva</th><th>Total</th>
              </tr>
            </thead>
            <tbody className="block @3xl:table-row-group">
              {rows.map(({ id, account, category, main, saved, total, incomplete, lots, remaining }) => {
                const open = expanded.includes(id);
                return <Fragment key={id}>
                  <tr className="grid grid-cols-2 items-center gap-x-2 gap-y-2 border-b py-3 @3xl:table-row @3xl:[&>td]:py-3 @3xl:[&>td]:pr-2">
                    <th scope="row" className="font-medium">
                      <button type="button" aria-expanded={open} onClick={() => setExpanded(prev => open ? prev.filter(key => key !== id) : [...prev, id])}
                        className="flex min-h-(--control-height) w-full items-center gap-2 text-left hover:text-primary">
                        <ChevronDownIcon className={`size-4 shrink-0 text-muted-foreground ${open ? "" : "-rotate-90"}`} aria-hidden />
                        {investmentCategoryLabels[category]}
                      </button>
                    </th>
                    <td className="text-right text-muted-foreground @3xl:text-left @3xl:text-foreground">{account.name}</td>
                    <td><span className="block text-xs text-muted-foreground @3xl:hidden">Longo prazo</span>{main && main !== "0" ? money(main) : "—"}</td>
                    <td className="text-right @3xl:text-left"><span className="block text-xs text-muted-foreground @3xl:hidden">Reserva</span>{saved && saved !== "0" ? money(saved) : "—"}</td>
                    <td className="col-span-2 font-semibold"><span className="text-muted-foreground @3xl:hidden">Total </span>{money(total.toString())}{incomplete && <span className="ml-1 text-xs font-normal text-muted-foreground">Parcial</span>}</td>
                  </tr>
                  {open && <tr className="block bg-muted/30 @3xl:table-row">
                    <td colSpan={5} className="block p-4 @3xl:table-cell">
                      <div className="grid min-w-0 gap-2">
                        <p className="text-muted-foreground">{account.name} · Posição em {formatDate(account.referenceOn)}</p>
                        {historical && <p>Os detalhes abaixo mostram os lotes e saldos atuais.</p>}
                        {!!remaining.length && <h3 className="font-medium">Saldo sem detalhamento</h3>}
                        {remaining.map(item => <p key={item.purpose} className="flex flex-wrap justify-between gap-2">{purposes[item.purpose]}<span>{money(item.amountMinor)}</span></p>)}
                        {!lots.length && data && <p className="text-muted-foreground">Nenhum lote aberto nesta seleção.</p>}
                        {lots.length > 0 && <p className="text-muted-foreground">O valor informado permanece até o próximo reajuste.</p>}
                        {lots.map(lot => renderLot(lot, account.accountId))}
                      </div>
                    </td>
                  </tr>}
                </Fragment>;
              })}
            </tbody>
          </table> : <p className="py-4 text-muted-foreground">Nenhuma posição nesta seleção.</p>}
        </Tabs.Panel>
        <Tabs.Panel value="movements" className={`pt-5 ${panelMotion}`}>
          {movements}
          {status}
          {data && <OperationHistory accounts={accounts} books={data.books} from={from} to={to} />}
        </Tabs.Panel>
        <Tabs.Panel value="history" className={`pt-5 ${panelMotion}`} keepMounted>{history}</Tabs.Panel>
      </div>
    </Tabs.Root>
    {draft && <LotDialog {...draft} assets={assets} references={references} csrf={csrf ?? ""}
      close={() => setDraft(undefined)} saved={() => { setDraft(undefined); retry(); refreshReport(); }} />}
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
    setBusy(true);
    const contracts = await loadContracts().catch(() => null);
    setBusy(false);
    if (!contracts) return setError("Não foi possível confirmar a operação. Tente novamente.");
    const parsed = mode === "asset" ? contracts.assetInputSchema.safeParse({
      category, name: text("name"), type: text("type"), issuerId: text("issuerId") || undefined,
      code: text("code") || undefined, series: text("series") || undefined, coupon: text("coupon") || undefined,
    }) : contracts.lotCommandSchema.safeParse({ accountId, on: text("on"), version: book.version, reference: text("reference"), action });
    if (!parsed.success) return setError("Confira os campos. Use até dois decimais para reais, oito para taxas, preços e quantidades. Preencha a projeção completa ou deixe-a vazia.");
    const body = JSON.stringify(parsed.data);
    const headers = { "content-type": "application/json", ...(csrf && { "x-csrf-token": csrf }) };
    setBusy(true);
    try {
      if (mode !== "asset" && preview?.body !== body) {
        const effect = await investmentRequest(request, "/api/v1/investments/lots/preview", () => contracts.lotEffectSchema, { method: "POST", body, headers });
        setPreview({ body, effect });
        return;
      }
      if (pending.current?.body !== body) pending.current = { body, key: crypto.randomUUID() };
      await investmentRequest(request, mode === "asset" ? investmentAssetsPath : "/api/v1/investments/lots", () => contracts.createdIdResponseSchema, {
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
    <DialogContent mobile={mode === "reclassify" || mode === "valuation" ? "sheet" : "full"} className="sm:max-w-2xl" showCloseButton={!busy}>
      <DialogHeader><DialogTitle>{names[mode]}</DialogTitle>
        <DialogDescription>{lot ? selected?.name + " · " + formatDate(lot.contractedOn) + " · " + lot.quantity + " unidades" :
          mode === "asset" ? "Confira a emissão antes de criar um novo ativo." : "Valores em reais. Use vírgula para decimais, sem separador de milhar."}</DialogDescription>
      </DialogHeader>
      <form className="grid min-w-0 gap-4" onSubmit={submit} onChange={() => { setError(""); setPreview(undefined); }}>
        <fieldset disabled={busy} className="grid min-w-0 items-end gap-3 sm:grid-cols-2">
          {mode === "asset" ? <>
            {field("name", "Nome do ativo")}
            <label className="grid gap-1">Classe<NativeSelect className="w-full" value={category} onChange={e => setCategory(e.target.value)}>
              {investmentCategories.map(key => <option key={key} value={key}>{investmentCategoryLabels[key]}</option>)}</NativeSelect></label>
            {field("type", "Tipo (CDB, LCI, LCA, ação…)")}
            <label className="grid gap-1">Emissor<NativeSelect name="issuerId" className="w-full" required={category === "fixed_income"}>
              <option value="">Selecione a instituição</option>
              {references.institutions.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}</NativeSelect></label>
            {field("code", "Código ou ISIN", "text", false)}{field("series", "Série", "text", false)}
            {field("coupon", "Cupom da emissão", "text", false)}
            <p className="text-muted-foreground">Cadastre emissores em Configurações → Instituição.</p>
          </> : <>
            {field("on", mode === "terms" || mode === "valuation" || mode === "opening" || mode === "reclassify" ? "Data de referência" : "Liquidação", "date", true, today)}
            {field("reference", "Fonte ou documento")}
            {acquisition && <>
              <label className="grid gap-1 sm:col-span-2">Ativo<NativeSelect required value={assetId} className="w-full" onChange={e => setAssetId(e.target.value)}>
                <option value="">Selecione o ativo</option>
                {assets.map(row => <option key={row.id} value={row.id}>{[row.name, row.type, references.institutions.find(i => i.id === row.issuerId)?.name, row.series, row.code ?? row.id.slice(0, 8)].filter(Boolean).join(" · ")}</option>)}
              </NativeSelect></label>
              {mode === "buy" ? <label className="grid gap-1 sm:col-span-2">Origem do dinheiro<NativeSelect name="funding" className="w-full">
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
                <label className="grid gap-1">Remuneração<NativeSelect required name="rateMode" className="w-full" defaultValue={original?.mode}><option value="">Selecione</option>
                  {Object.entries(modes).map(([id, label]) => <option key={id} value={id}>{label}</option>)}</NativeSelect></label>
                {field("rate", "Taxa contratada (%)", "decimal", true, original?.rate)}
                {field("startsOn", "Início da remuneração", "date", true, original?.startsOn)}{field("maturityOn", "Vencimento", "date", true, original?.maturityOn)}
                {field("convention", "Base e capitalização", "text", true, original?.convention)}{field("payments", "Cronograma de pagamentos", "text", true, original?.payments)}
                {field("lockUntil", "Carência até", "date", false, original?.lockUntil)}{field("fixedReturn", "Rendimento fixo previsto em contrato (R$)", "decimal", false, majorInputFromMinor(original?.fixedReturnMinor ?? null))}
                {field("contract", "Texto da contratação", "text", false, original?.contract)}
                <details className="sm:col-span-2"><summary className="cursor-pointer py-3">Projeção da corretora (opcional)</summary>
                  <div className="grid gap-2 sm:grid-cols-2">{field("estimate", "Valor projetado (R$)", "decimal", false, majorInputFromMinor(original?.projection?.amountMinor ?? null))}
                    {field("estimatedOn", "Data da projeção", "date", false, original?.projection?.on)}{field("provider", "Fonte da projeção", "text", false, original?.projection?.source)}{field("assumptions", "Premissas", "text", false, original?.projection?.assumptions)}</div>
                </details>
              </>}
            </>}
            {(acquisition || mode === "reclassify") && <>
              {acquisition && <p className="text-muted-foreground sm:col-span-2">Para uma aplicação inteira sem cotas, informe 1 e use frações nas saídas parciais.</p>}
              {field("quantity", "Quantidade", "decimal", true, lot?.quantity.replace(".", ","))}
              <label className="grid gap-1">Finalidade<NativeSelect name="purpose" required className="w-full">
                <option value="">Selecione</option>{Object.entries(purposes).filter(([id]) => id !== lot?.purpose).map(([id,name]) => <option key={id} value={id}>{name}</option>)}
              </NativeSelect></label>
            </>}
            {mode === "valuation" && <>
              <label className="grid gap-1">Referência<NativeSelect name="basis" className="w-full" value={basis} onChange={e => setBasis(e.target.value)}><option value="manual">Reajuste manual</option><option value="market">Mercado</option><option value="curve">Curva</option></NativeSelect></label>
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
                <label className="grid gap-1">Tipo de saída<NativeSelect className="w-full" name="reason"><option value="sale">Venda a mercado</option><option value="redemption">Resgate</option><option value="maturity">Vencimento</option></NativeSelect></label>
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
