"use client";

import { scopedRequest } from "./active-space";
import { useEffect, useId, useRef, useState, type FormEvent, type Ref } from "react";
import {
  pluggyReconciliationObservationSchema,
  pluggyReviewPreviewInputSchema,
  pluggyReviewPreviewSchema,
} from "@finance/contracts";
import { z } from "zod";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { categoryPath } from "./category-path";
import { formatCurrencyMinor, formatDate } from "./finance-format";
import { ListSkeleton } from "./workspace-skeleton";
import type { AccountOption, CategoryOption } from "./workspace-types";

export type PluggyReviewProps = {
  csrf: string;
  authenticated: boolean | null;
  accounts: readonly Pick<AccountOption, "id" | "name" | "type" | "isArchived">[];
  categories: readonly CategoryOption[];
  observationId?: string | null;
  /** Changes when a run, a link or a connection may have changed the queue. */
  revision?: number;
  onApplied?: () => void | Promise<void>;
};

const reviewUrl = "/api/integrations/pluggy/review";
const queueResponse = z.object({
  ok: z.literal(true),
  data: z.object({
    enabled: z.boolean(),
    observations: z.array(pluggyReconciliationObservationSchema.extend({ proposalContext: z.string().nullable() })),
  }),
});
const previewResponse = z.object({ ok: z.literal(true), data: pluggyReviewPreviewSchema });
const decisionResponse = z.object({ ok: z.literal(true), data: z.object({ transactionId: z.uuid().nullable() }) });

type ReviewQueue = z.infer<typeof queueResponse>["data"];
type Observation = ReviewQueue["observations"][number];
type ReviewRequest = z.input<typeof pluggyReviewPreviewInputSchema>;
type ReviewPreview = z.infer<typeof pluggyReviewPreviewSchema>;

const observationLabels: Record<Observation["state"], string> = {
  unmatched: "Revisão necessária",
  possible_duplicate: "Possível duplicata",
  divergence: "Divergência",
  missing_local: "Possível lançamento ausente",
  resolved: "Resolvida",
};

const decisionLabels: Record<ReviewPreview["decision"]["action"], string> = {
  link: "Vincular a lançamento existente",
  reject: "Descartar pendência",
  defer: "Adiar por 7 dias",
  create: "Criar lançamento",
  correct: "Corrigir lançamento",
  refund: "Estornar lançamento no Marvin",
  replace: "Substituir lançamento",
};

export function PluggyReview({ csrf, authenticated, accounts, categories, observationId, revision, onApplied }: PluggyReviewProps) {
  const id = useId();
  const confirmation = useRef<HTMLHeadingElement>(null);
  const selector = useRef<HTMLSelectElement>(null);
  const busyRef = useRef(false);
  const [queue, setQueue] = useState<ReviewQueue | null>(null);
  const [lastFetchError, setLastFetchError] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [preview, setPreview] = useState<ReviewPreview | null>(null);
  const [linkSettled, setLinkSettled] = useState(false);
  const [busy, setBusy] = useState<"preview" | "commit" | null>(null);
  const [notice, setNotice] = useState<{ text: string; error: boolean } | null>(null);

  useEffect(() => {
    if (!authenticated) return;
    const controller = new AbortController();
    void scopedRequest(reviewUrl, { cache: "no-store", signal: controller.signal }).then(async response => {
      if (!response.ok) throw new Error();
      const result = queueResponse.parse(await response.json());
      if (controller.signal.aborted) return;
      setQueue(result.data);
      setLastFetchError(false);
    }).catch(() => {
      if (!controller.signal.aborted) setLastFetchError(true);
    });
    return () => controller.abort();
  }, [authenticated, refresh, revision]);

  useEffect(() => {
    if (!preview || !confirmation.current) return;
    confirmation.current.focus({ preventScroll: true });
    confirmation.current.scrollIntoView({ block: "center" });
  }, [preview]);

  const pending = queue?.observations.filter(observation => observation.state !== "resolved") ?? [];
  const observation = pending.find(item => item.id === (selectedId ?? observationId)) ?? pending[0];
  // Falling back to another item would present it as the one the link was about.
  const linkMissing = Boolean(observationId && queue && !linkSettled && !selectedId && !pending.some(item => item.id === observationId));
  const creditCard = accounts.find(account => account.id === observation?.accountId)?.type === "credit_card";
  const activePreview = preview?.observationId === observation?.id && preview?.observationVersion === observation?.version ? preview : null;
  const canReview = Boolean(queue?.enabled && csrf) && !lastFetchError;

  async function requestPreview(decision: ReviewRequest["decision"]) {
    if (!observation || !canReview || busyRef.current) return;
    const input = pluggyReviewPreviewInputSchema.safeParse({
      observationId: observation.id, observationVersion: observation.version, decision,
    });
    if (!input.success) {
      setNotice({ text: "Confira os dados do lançamento.", error: true });
      return;
    }

    busyRef.current = true;
    setBusy("preview");
    setNotice(null);
    try {
      const response = await scopedRequest(`${reviewUrl}/preview`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-csrf-token": csrf },
        body: JSON.stringify(input.data),
      });
      if (response.status === 409) {
        const message = z.object({ error: z.object({ message: z.string() }) }).safeParse(await response.json().catch(() => null));
        setQueue(null);
        setRefresh(value => value + 1);
        setNotice({ text: message.data?.error.message ?? "A pendência mudou. Confira os dados atualizados.", error: true });
        return;
      }
      if (!response.ok) throw new Error();
      const { data } = previewResponse.parse(await response.json());
      if (data.observationId !== observation.id || data.observationVersion !== observation.version) throw new Error();
      setPreview(data);
    } catch {
      setNotice({ text: "Não foi possível preparar a prévia. Confira os dados e tente novamente.", error: true });
    } finally {
      busyRef.current = false;
      setBusy(null);
    }
  }

  async function applyDecision() {
    if (!activePreview || !canReview || busyRef.current) return;
    if (Date.parse(activePreview.expiresAt) <= Date.now()) {
      setPreview(null);
      setNotice({ text: "A prévia expirou. Revise o lançamento novamente.", error: true });
      return;
    }

    busyRef.current = true;
    setBusy("commit");
    setNotice(null);
    try {
      const response = await scopedRequest(reviewUrl, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-csrf-token": csrf,
          "idempotency-key": activePreview.previewId,
        },
        body: JSON.stringify({ previewId: activePreview.previewId }),
      });
      if (response.status === 409) {
        setPreview(null);
        setQueue(null);
        setRefresh(value => value + 1);
        setNotice({ text: "A prévia ficou desatualizada. Confira a pendência e gere outra prévia.", error: true });
        return;
      }
      if (!response.ok) throw new Error();
      decisionResponse.parse(await response.json());
    } catch {
      setNotice({ text: "Não foi possível confirmar. Tente novamente para conferir o resultado.", error: true });
      return;
    } finally {
      busyRef.current = false;
      setBusy(null);
    }

    setPreview(null);
    setLinkSettled(true);
    setQueue(null);
    setRefresh(value => value + 1);
    setNotice({ text: appliedNotice(activePreview.decision.action, observation?.removedAt ?? null), error: false });
    try {
      await onApplied?.();
    } catch {
      setNotice({ text: "Decisão registrada. Atualize a página para ver o resultado.", error: false });
    }
  }

  if (!authenticated) return null;

  return <Card id="pluggy-review" className="mb-4 scroll-mt-4" aria-busy={busy !== null || (!queue && !lastFetchError)}>
    <CardHeader>
      <CardTitle><h2>Revisão de lançamentos Pluggy</h2></CardTitle>
      <CardDescription>Compare a movimentação bancária com os lançamentos do Marvin.</CardDescription>
    </CardHeader>
    <CardContent className="grid min-w-0 gap-4">
      {notice && <Alert role={notice.error ? "alert" : "status"} variant={notice.error ? "destructive" : "default"}>
        <AlertDescription>{notice.text}</AlertDescription>
      </Alert>}
      {lastFetchError ? <div className="grid justify-items-start gap-2">
        <Alert variant="destructive"><AlertDescription>Não foi possível carregar as pendências.</AlertDescription></Alert>
        <Button type="button" variant="outline" onClick={() => setRefresh(value => value + 1)}>Tentar novamente</Button>
      </div> : !queue ? <ListSkeleton rows={2} /> : !queue.enabled ? <p className="text-sm text-muted-foreground">
        Ative a conciliação para revisar lançamentos.
      </p> : linkMissing ? <div className="grid justify-items-start gap-2">
        <p className="text-sm text-muted-foreground">A pendência deste link já foi revisada ou pertence a outro espaço financeiro.</p>
        {pending.length > 0 && <Button type="button" variant="outline" onClick={() => setLinkSettled(true)}>Ver pendências deste espaço</Button>}
      </div> : !observation ? <p className="text-sm text-muted-foreground">Nenhuma movimentação aguarda revisão.</p> : <>
        <div className="grid min-w-0 gap-2">
          <Label htmlFor={id}>Movimentação pendente</Label>
          <NativeSelect ref={selector} id={id} value={observation.id} className="w-full" disabled={busy !== null} onChange={event => {
            setSelectedId(event.target.value);
            setPreview(null);
            setNotice(null);
          }}>
            {pending.map(item => <NativeSelectOption key={item.id} value={item.id}>
              {item.description} · {formatCurrencyMinor(item.amountMinor, "BRL")}
            </NativeSelectOption>)}
          </NativeSelect>
        </div>
        <ObservationDetails observation={observation} creditCard={creditCard} accountName={accounts.find(account => account.id === observation.accountId)?.name} />
        {activePreview ? <PluggyReviewPreviewPanel preview={activePreview} candidates={observation.candidates} accounts={accounts}
          categories={categories} headingRef={confirmation} canConfirm={canReview} pending={busy === "commit"}
          onConfirm={() => void applyDecision()} onBack={() => {
            setPreview(null);
            selector.current?.focus();
          }} /> : <>
          {observation.candidates.length > 0 && <section className="grid gap-2 border-t pt-3" aria-labelledby={`${id}-candidates`}>
            <h3 id={`${id}-candidates`} className="font-medium">Possíveis lançamentos no Marvin</h3>
            <ul className="divide-y divide-border">
              {observation.candidates.map(candidate => <li key={candidate.transactionId} className="grid gap-2 py-2 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center">
                <div className="grid min-w-0 gap-1">
                  <p className="break-words font-medium">{candidate.description}</p>
                  <p className="text-sm text-muted-foreground">
                    <time dateTime={candidate.occurredOn}>{formatDate(candidate.occurredOn)}</time> · {formatCurrencyMinor(candidate.amountMinor, "BRL")}
                  </p>
                  {candidate.reasons.length > 0 && <ul className="list-disc space-y-0.5 pl-4 text-sm text-muted-foreground">
                    {candidate.reasons.map((reason, index) => <li key={index} className="break-words">{reason}</li>)}
                  </ul>}
                </div>
                {candidate.amountMinor !== observation.amountMinor ? creditCard ? <div className="grid justify-items-start gap-2">
                  <p className="text-sm text-muted-foreground">O valor é diferente. Se for a mesma compra, estorne este lançamento e crie outro com o valor do banco.</p>
                  <Button type="button" variant="outline" disabled={!canReview || busy !== null} aria-label={`Estornar ${candidate.description}`}
                    onClick={() => void requestPreview({ action: "refund", transactionId: candidate.transactionId })}>Estornar lançamento</Button>
                </div> : <p className="text-sm text-muted-foreground">
                  O valor é diferente. Se for a mesma movimentação, cancele o lançamento em Transações e crie outro com o valor do banco.
                </p> : <Button type="button" className="justify-self-start" variant="outline" disabled={!canReview || busy !== null}
                  aria-label={`Revisar vínculo com ${candidate.description}`}
                  onClick={() => void requestPreview({ action: "link", transactionId: candidate.transactionId })}>
                  Revisar vínculo
                </Button>}
              </li>)}
            </ul>
          </section>}
          <CreateReviewForm key={`${observation.id}-${observation.version}`} observation={observation} categories={categories}
            creditCard={creditCard}
            disabled={!canReview || busy !== null} onPreview={decision => void requestPreview(decision)} />
          <div className="flex flex-wrap gap-2">
            {creditCard && observation.linkedTransactionId && <Button type="button" variant="outline" disabled={!canReview || busy !== null}
              onClick={() => void requestPreview({ action: "refund", transactionId: observation.linkedTransactionId! })}>Estornar lançamento</Button>}
            <Button type="button" variant="outline" disabled={!canReview || busy !== null} onClick={() => void requestPreview({ action: "defer" })}>Adiar por 7 dias</Button>
            <Button type="button" variant="outline" disabled={!canReview || busy !== null} onClick={() => void requestPreview({ action: "reject" })}>{observation.linkedTransactionId ? "Encerrar sem alterar" : "Descartar pendência"}</Button>
            {busy === "preview" && <span role="status" className="self-center text-sm text-muted-foreground">Preparando prévia…</span>}
          </div>
        </>}
      </>}
    </CardContent>
  </Card>;
}

export function PluggyReviewPreviewPanel({ preview, candidates, accounts, categories, headingRef, canConfirm, pending, onConfirm, onBack }: {
  preview: ReviewPreview;
  candidates: Observation["candidates"];
  accounts: PluggyReviewProps["accounts"];
  categories: PluggyReviewProps["categories"];
  headingRef?: Ref<HTMLHeadingElement>;
  canConfirm: boolean;
  pending: boolean;
  onConfirm: () => void;
  onBack: () => void;
}) {
  const { decision, impact } = preview;
  const candidate = decision.action === "link"
    ? candidates.find(item => item.transactionId === decision.transactionId)
    : null;
  const installment = impact?.installments?.[0];
  return <section className="grid gap-3 rounded-lg border p-3">
    <h3 ref={headingRef} tabIndex={-1} className="font-medium focus-visible:outline-2 focus-visible:outline-ring">Confirmar decisão</h3>
    <p className="text-sm">{decisionLabels[decision.action]}</p>
    {candidate && <div className="grid gap-1 text-sm">
      <p className="break-words">{candidate.description}</p>
      <p><time dateTime={candidate.occurredOn}>{formatDate(candidate.occurredOn)}</time> · {formatCurrencyMinor(candidate.amountMinor, "BRL")}</p>
    </div>}
    {decision.action === "create" && <div className="grid gap-1 text-sm">
      <p className="break-words">{decision.operation.description}</p>
      <p>Data do lançamento <time dateTime={decision.operation.occurredOn}>{formatDate(decision.operation.occurredOn)}</time></p>
    </div>}
    {decision.action === "refund" && <p className="text-sm text-muted-foreground">{impact
      ? "O estorno entra na fatura atual e não pode ser desfeito. A compra original continua no histórico."
      : "O lançamento já corresponde a outra movimentação. Ele não será alterado, e esta movimentação volta para a revisão."}</p>}
    {impact && <>
      <dl className="grid gap-2 text-sm">
        {impact.entries.map((entry, index) => <div key={`${entry.accountId}-${index}`} className="flex min-w-0 flex-wrap justify-between gap-x-3">
          <dt className="break-words">{accounts.find(account => account.id === entry.accountId)?.name ?? "Conta vinculada"}</dt>
          <dd className="min-w-0 break-words tabular-nums">{formatCurrencyMinor(entry.amountMinor, "BRL")}</dd>
        </div>)}
        {impact.allocations.map((allocation, index) => <div key={`${allocation.categoryId}-${index}`} className="flex min-w-0 flex-wrap justify-between gap-x-3">
          <dt className="break-words">{categories.find(category => category.id === allocation.categoryId)?.name ?? "Sem categoria"}</dt>
          <dd className="min-w-0 break-words tabular-nums">{formatCurrencyMinor(allocation.amountMinor, "BRL")}</dd>
        </div>)}
      </dl>
      {installment && impact.installments?.length === 1 && <p className="text-sm text-muted-foreground">
        Fatura com vencimento em <time dateTime={installment.dueOn}>{formatDate(installment.dueOn)}</time>
      </p>}
    </>}
    <div className="flex flex-wrap gap-2">
      <Button type="button" disabled={!canConfirm || pending} onClick={onConfirm}>
        {pending ? "Confirmando…" : "Confirmar decisão"}
      </Button>
      <Button type="button" variant="outline" disabled={pending} onClick={onBack}>Voltar à revisão</Button>
    </div>
  </section>;
}

function appliedNotice(action: ReviewPreview["decision"]["action"], removedAt: string | null) {
  if (action === "create") return "Lançamento registrado.";
  if (action !== "refund") return "Decisão registrada.";
  return removedAt ? "Decisão registrada." : "Decisão registrada. Crie um lançamento com o valor do banco.";
}

function linkedHint(removed: boolean, creditCard: boolean) {
  if (removed) return `O banco retirou esta movimentação, mas o lançamento vinculado continua no Marvin. ${creditCard
    ? "Se a compra não existiu, estorne o lançamento." : "Se ela não existiu, cancele o lançamento em Transações."}`;
  return `O valor ou a conta não corresponde ao lançamento vinculado. ${creditCard
    ? "Compras no crédito não têm o valor corrigido. Estorne o lançamento e crie outro com o valor do banco."
    : "Cancele o lançamento em Transações, execute Conferir agora e crie outro com os dados do banco."}`;
}

function ObservationDetails({ observation, accountName, creditCard }: { observation: Observation; accountName?: string; creditCard: boolean }) {
  const date = observation.occurredOn ?? observation.bookedOn;
  return <div className="grid gap-2 border-t pt-3">
    <div className="flex min-w-0 flex-wrap justify-between gap-x-3 gap-y-1">
      <h3 className="min-w-0 break-words font-medium">{observation.description}</h3>
      <strong className="min-w-0 break-words tabular-nums">{formatCurrencyMinor(observation.amountMinor, "BRL")}</strong>
    </div>
    <p className="break-words text-sm text-muted-foreground">
      {accountName && <>{accountName} · </>}
      {date && <><time dateTime={date}>{formatDate(date)}</time> · </>}
      {observationLabels[observation.state]}
    </p>
    {observation.linkedTransactionId && <p className="text-sm">{linkedHint(observation.removedAt !== null, creditCard)}</p>}
    {observation.status === "open_bill" && <p className="text-sm text-muted-foreground">Compra em fatura aberta.</p>}
    {observation.status === "unknown" && <p className="text-sm text-muted-foreground">O banco não confirmou a situação desta movimentação. Ela será conferida na próxima coleta.</p>}
    {observation.status === "pending" && <p className="text-sm text-muted-foreground">O banco ainda não confirmou esta movimentação.</p>}
    {observation.proposalContext && <div className="grid gap-0.5 rounded-lg bg-muted px-3 py-2 text-sm">
      <p className="font-medium">Contexto sugerido pelo Hermes</p>
      <p className="whitespace-pre-wrap break-words">{observation.proposalContext}</p>
    </div>}
  </div>;
}

function CreateReviewForm({ observation, categories, creditCard, disabled, onPreview }: {
  observation: Observation;
  creditCard: boolean;
  categories: readonly CategoryOption[];
  disabled: boolean;
  onPreview: (decision: ReviewRequest["decision"]) => void;
}) {
  const id = useId();
  const amount = BigInt(observation.amountMinor);
  const unknown = observation.kind === "unknown";
  const kind = !unknown ? observation.kind : creditCard ? "credit_purchase" : amount > 0n ? "income" : "expense";
  if (observation.linkedTransactionId || (observation.status !== "posted" && observation.status !== "open_bill")) return null;
  if (kind !== "income" && kind !== "expense" && kind !== "credit_purchase") {
    return observation.candidates.length > 0 ? null : <p className="text-sm text-muted-foreground">{kind === "installment"
      ? "Parcelas não são vinculadas à compra parcelada. Confira se a compra está em Transações e descarte esta pendência."
      : "Registre em Transações e execute Conferir agora para vincular."}</p>;
  }
  const occurredOn = observation.occurredOn ?? observation.bookedOn;
  if (!occurredOn) return null;
  if ((kind === "income" && amount <= 0n) || (kind !== "income" && amount >= 0n)) return null;
  const amountMinor = (amount < 0n ? -amount : amount).toString();
  const fixedDate = occurredOn;
  const separate = observation.candidates.length > 0 ? { separateFrom: observation.candidates.map(candidate => candidate.transactionId) } : {};
  const postedOn = observation.bookedOn && observation.bookedOn >= occurredOn ? observation.bookedOn : null;

  function prepare(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (disabled) return;
    const fields = new FormData(event.currentTarget);
    const categoryId = String(fields.get("categoryId") ?? "") || null;
    const metadata = {
      occurredOn: fixedDate,
      postedOn,
      description: String(fields.get("description") ?? ""),
    };
    if (kind === "credit_purchase") {
      onPreview({ action: "create", ...separate, operation: {
        ...metadata, operation: "credit_purchase", cardAccountId: observation.accountId,
        totalAmountMinor: amountMinor, installmentCount: 1, allocations: [{ categoryId, amountMinor }],
      } });
      return;
    }
    const payment = z.enum(["pix", "debit", "bank_transfer", "other"]).safeParse(fields.get("paymentMethod"));
    if (!payment.success) return;
    const paymentMethod = payment.data;
    onPreview({ action: "create", ...separate, operation: kind === "income"
      ? { ...metadata, operation: "income", accountId: observation.accountId, amountMinor, categoryId, paymentMethod }
      : { ...metadata, operation: "expense", accountId: observation.accountId, amountMinor, paymentMethod, allocations: [{ categoryId, amountMinor }] } });
  }

  const categoryType = kind === "income" ? "income" : "expense";
  const allCategories = [...categories];
  const categoryOptions = allCategories.filter(category => category.type === categoryType && !category.isArchived);
  return <details className="border-t pt-2">
    <summary className="min-h-11 cursor-pointer py-2.5 font-medium">{observation.candidates.length > 0 ? "É outra movimentação? Criar lançamento separado" : "Criar lançamento"}</summary>
    {unknown && <p className="pb-3 text-sm text-muted-foreground">
      O banco não informou o tipo. Continue somente se for {kind === "income" ? "uma receita" : "uma despesa"}. Transferência entre suas contas,
      pagamento de fatura e estorno devem ser registrados em Transações e vinculados na próxima conferência.
    </p>}
    <form method="post" className="grid gap-3" onSubmit={prepare}>
      <div className="grid gap-2">
        <Label htmlFor={`${id}-description`}>Descrição</Label>
        <Input id={`${id}-description`} name="description" defaultValue={observation.description} maxLength={500} required disabled={disabled} />
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="grid min-w-0 gap-2">
          <Label htmlFor={`${id}-category`}>Categoria</Label>
          <NativeSelect id={`${id}-category`} name="categoryId" className="w-full" disabled={disabled}>
            <NativeSelectOption value="">Sem categoria</NativeSelectOption>
            {categoryOptions.map(category => <NativeSelectOption key={category.id} value={category.id}>{categoryPath(category, allCategories)}</NativeSelectOption>)}
          </NativeSelect>
        </div>
        {kind !== "credit_purchase" && <div className="grid min-w-0 gap-2">
          <Label htmlFor={`${id}-method`}>Forma de pagamento</Label>
          <NativeSelect id={`${id}-method`} name="paymentMethod" className="w-full" defaultValue="other" disabled={disabled}>
            <NativeSelectOption value="other">Outra</NativeSelectOption>
            <NativeSelectOption value="pix">Pix</NativeSelectOption>
            <NativeSelectOption value="debit">Débito</NativeSelectOption>
            <NativeSelectOption value="bank_transfer">Transferência bancária</NativeSelectOption>
          </NativeSelect>
        </div>}
      </div>
      <Button type="submit" variant="outline" className="justify-self-start" disabled={disabled}>Ver prévia do lançamento</Button>
    </form>
  </details>;
}
