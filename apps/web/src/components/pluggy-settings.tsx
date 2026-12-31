"use client";

import { useId, useRef, useState, type FormEvent } from "react";
import type {
  pluggyAccountLinksSchema,
  pluggyConnectionInputSchema,
  pluggySettingsPatchSchema,
  PluggyConnection,
  PluggySettings,
  PluggySyncSummary,
} from "@finance/contracts";
import { loadContracts } from "@/lib/contract-schemas";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Skeleton } from "@/components/ui/skeleton";
import { formatDate, todayCivil } from "./finance-format";
import type { AccountOption } from "./workspace-types";

export type PluggySettingsPanelProps = {
  settings: PluggySettings | null;
  connections: readonly PluggyConnection[];
  accounts: readonly Pick<AccountOption, "id" | "name" | "type" | "isArchived">[];
  loading?: boolean;
  error?: boolean;
  connectionsError?: boolean;
  onRetry?: () => void;
  onSaveSettings: (input: ReturnType<typeof pluggySettingsPatchSchema.parse>) => Promise<void>;
  onAddConnection: (input: ReturnType<typeof pluggyConnectionInputSchema.parse>) => Promise<void>;
  onReplaceConnection: (connectionId: string, itemId: string) => Promise<void>;
  onRemoveConnection: (connectionId: string) => Promise<void>;
  onSaveLinks: (links: ReturnType<typeof pluggyAccountLinksSchema.parse>) => Promise<void>;
  onRun: () => Promise<PluggySyncSummary>;
};

const dateAndTime = new Intl.DateTimeFormat("pt-BR", {
  timeZone: "America/Sao_Paulo", dateStyle: "short", timeStyle: "short",
});

const connectionLabels: Record<PluggyConnection["status"], string> = {
  active: "Ativa",
  attention: "Atualização em andamento ou incompleta",
  expired: "Autorização expirada",
  unauthorized: "Client Secret inválido ou expirado",
  unverified: "A Pluggy não confirmou que é um banco real",
  unavailable: "Indisponível. Confira o Item ID no Pluggy Passport",
};

function syncNotice(result: PluggySyncSummary) {
  switch (result.status) {
    case "paused": return { text: "A conciliação está pausada.", error: true };
    case "failed": return { text: "Não foi possível concluir a conferência. Tente novamente.", error: true };
    case "in_progress": return { text: "Já existe uma conferência em andamento.", error: false };
    case "partial": return { text: "A conferência terminou com dados incompletos. Confira as conexões e tente novamente.", error: true };
    case "succeeded": return {
      text: result.pending === 1
        ? "Conferência concluída. Uma movimentação aguarda revisão."
        : result.pending > 1
          ? `Conferência concluída. ${result.pending} movimentações aguardam revisão.`
          : "Conferência concluída. Nenhuma movimentação aguarda revisão.",
      error: false,
    };
  }
}

function UnreadableMovements({ rows }: { rows: PluggyConnection["accounts"][number]["unreadable"] }) {
  const shown = rows.slice(0, 5), rest = rows.length - shown.length;
  return <Alert><AlertDescription className="grid gap-1">
    <p>{rows.length === 1 ? "O Marvin não conseguiu ler uma movimentação desta conta." : `O Marvin não conseguiu ler ${rows.length} movimentações desta conta.`} Confira no extrato do banco e, se faltar, registre em Transações.</p>
    <ul className="list-disc pl-4">
      {shown.map(row => <li key={row.id} className="break-words">{row.bookedOn ? <time dateTime={row.bookedOn}>{formatDate(row.bookedOn)}</time> : "Sem data"} · {row.description ?? "Sem descrição"}</li>)}
      {rest > 0 && <li>{rest === 1 ? "Mais uma" : `Mais ${rest}`}</li>}
    </ul>
  </AlertDescription></Alert>;
}

export function PluggySettingsPanel({
  settings, connections, accounts, loading = false, error = false, connectionsError = false, onRetry,
  onSaveSettings, onAddConnection, onReplaceConnection, onRemoveConnection, onSaveLinks, onRun,
}: PluggySettingsPanelProps) {
  const id = useId();
  const inflight = useRef(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [linkDrafts, setLinkDrafts] = useState<Record<string, string>>({});
  const [notice, setNotice] = useState<{ text: string; error: boolean } | null>(null);
  const today = todayCivil();
  const earliestStart = new Date(Date.parse(today) - 90 * 86_400_000).toISOString().slice(0, 10);
  // While the connections are unknown, the run itself tells whether there is something to check.
  const hasLinks = loading || connectionsError || connections.some(connection => connection.hasLinks);
  const linkChanges = connections.flatMap(connection =>
    connection.accounts.flatMap(external => {
      const accountId = linkDrafts[`${id}-${connection.id}-${external.externalAccountId}`];
      if (accountId === undefined || accountId === (external.linkedAccountId ?? "")) return [];
      return [{ connectionId: connection.id, externalAccountId: external.externalAccountId, accountId: accountId || null }];
    }),
  );

  async function perform(action: string, work: () => Promise<{ text: string; error: boolean }>, failure: string) {
    if (inflight.current) return;
    inflight.current = true;
    setBusy(action);
    setNotice(null);
    try {
      setNotice(await work());
    } catch {
      setNotice({ text: failure, error: true });
    } finally {
      inflight.current = false;
      setBusy(null);
    }
  }

  async function saveCredentials(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!settings || inflight.current) return;
    const form = event.currentTarget;
    const fields = new FormData(form);
    const clientId = String(fields.get("clientId") ?? "").trim();
    const clientSecret = String(fields.get("clientSecret") ?? "");
    const secretInput = form.querySelector<HTMLInputElement>('input[name="clientSecret"]');
    if (secretInput) secretInput.value = "";

    if (!clientSecret && (!settings.configured || settings.clientId !== clientId)) {
      setNotice({ text: "Informe o Client Secret para este Client ID.", error: true });
      secretInput?.focus();
      return;
    }

    if (!clientSecret) {
      setNotice({ text: "As credenciais atuais foram mantidas.", error: false });
      return;
    }

    const contracts = await loadContracts().catch(() => null);
    if (!contracts) return setNotice({ text: "Não foi possível validar os dados. Tente novamente.", error: true });
    const parsed = contracts.pluggySettingsPatchSchema.safeParse({ clientId, clientSecret });
    if (!parsed.success) {
      setNotice({ text: "Confira o Client ID e o Client Secret.", error: true });
      return;
    }

    void perform("credentials", async () => {
      await onSaveSettings(parsed.data);
      return { text: settings.configured && settings.clientId !== clientId
        ? "Credenciais salvas. A conciliação foi pausada. Troque o Item ID de cada conexão, vincule as contas e ative novamente."
        : "Credenciais salvas.", error: false };
    }, "Não foi possível salvar as credenciais. Confira os dados no Pluggy Passport.");
  }

  async function addConnection(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = new FormData(form);
    const contracts = await loadContracts().catch(() => null);
    if (!contracts) return setNotice({ text: "Não foi possível validar os dados. Tente novamente.", error: true });
    const parsed = contracts.pluggyConnectionInputSchema.safeParse({
      itemId: String(fields.get("itemId") ?? "").trim(),
      name: fields.get("name"),
    });
    if (!parsed.success) {
      setNotice({ text: "Confira o nome e o Item ID da conexão.", error: true });
      return;
    }

    void perform("connection", async () => {
      await onAddConnection(parsed.data);
      form.reset();
      return { text: "Conexão adicionada.", error: false };
    }, "Não foi possível adicionar a conexão. Confira o Item ID e se a conexão está disponível na API no Pluggy Passport.");
  }

  async function replaceConnection(event: FormEvent<HTMLFormElement>, connectionId: string) {
    event.preventDefault();
    const itemId = String(new FormData(event.currentTarget).get("itemId") ?? "").trim();
    const contracts = await loadContracts().catch(() => null);
    if (!contracts) return setNotice({ text: "Não foi possível validar os dados. Tente novamente.", error: true });
    if (!contracts.pluggyConnectionReplaceSchema.safeParse({ connectionId, itemId }).success) {
      return setNotice({ text: "Confira o Item ID da conexão.", error: true });
    }
    void perform("connection", async () => {
      await onReplaceConnection(connectionId, itemId);
      setLinkDrafts({});
      return { text: "Item ID atualizado. Vincule as contas desta conexão novamente.", error: false };
    }, "Não foi possível trocar o Item ID. Confira se a conexão está disponível na API no Pluggy Passport.");
  }

  function removeConnection(connectionId: string) {
    void perform("connection", async () => {
      await onRemoveConnection(connectionId);
      setLinkDrafts({});
      return { text: "Conexão removida.", error: false };
    }, "Não foi possível remover a conexão. Tente novamente.");
  }

  function saveLinks(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (linkChanges.length === 0) return;
    void perform("links", async () => {
      await onSaveLinks(linkChanges);
      setLinkDrafts({});
      return { text: "Vínculos salvos.", error: false };
    }, "Não foi possível salvar os vínculos. Confira se cada conta do Marvin está vinculada uma única vez e tente novamente.");
  }

  async function updateReconciliation(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!settings) return;
    const reconciliationEnabled = !settings.reconciliationEnabled;
    const fromOn = String(new FormData(event.currentTarget).get("fromOn") ?? "");
    const nextStart = reconciliationEnabled && fromOn !== settings.fromOn ? fromOn : "";
    if (nextStart && (nextStart < earliestStart || nextStart > today)) {
      setNotice({ text: "Escolha uma data de início entre hoje e 90 dias atrás.", error: true });
      return;
    }
    const contracts = await loadContracts().catch(() => null);
    if (!contracts) return setNotice({ text: "Não foi possível validar os dados. Tente novamente.", error: true });
    const parsed = contracts.pluggySettingsPatchSchema.safeParse({
      reconciliationEnabled,
      ...(nextStart ? { fromOn: nextStart } : {}),
    });
    if (!parsed.success || (reconciliationEnabled && !fromOn && !settings.fromOn)) {
      setNotice({ text: "Informe a data de início para ativar a conciliação.", error: true });
      return;
    }
    void perform("reconciliation", async () => {
      await onSaveSettings(parsed.data);
      return { text: reconciliationEnabled ? "Conciliação ativada." : "Conciliação pausada.", error: false };
    }, "Não foi possível atualizar a conciliação. Confira a data ou tente novamente.");
  }

  return <Card className="mb-4" aria-busy={loading || busy !== null}>
    <CardHeader>
      <CardTitle><h2>Pluggy</h2></CardTitle>
      <CardDescription>Conecte suas contas para consultar extratos ou conferir lançamentos no Marvin.</CardDescription>
    </CardHeader>
    <CardContent className="grid gap-5">
      {loading && !settings ? <div role="status" className="grid gap-2">
        <span className="sr-only">Carregando configuração da Pluggy.</span>
        <Skeleton className="h-5 w-40" />
        <Skeleton className="h-11 w-full max-w-2xl" />
        <Skeleton className="h-11 w-full max-w-2xl" />
      </div> : error || !settings ? <div className="grid justify-items-start gap-2">
        <Alert variant="destructive"><AlertDescription>Não foi possível carregar a configuração da Pluggy.</AlertDescription></Alert>
        {onRetry && <Button type="button" variant="outline" onClick={onRetry}>Tentar novamente</Button>}
      </div> : <>
        <form key={settings.clientId} method="post" className="grid gap-3" onSubmit={saveCredentials}>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="grid min-w-0 gap-2">
              <Label htmlFor={`${id}-client-id`}>Client ID</Label>
              <Input id={`${id}-client-id`} name="clientId" defaultValue={settings.clientId ?? ""} autoComplete="off"
                spellCheck={false} autoCapitalize="none" maxLength={36} required disabled={busy !== null} />
            </div>
            <div className="grid min-w-0 gap-2">
              <Label htmlFor={`${id}-client-secret`}>Client Secret</Label>
              <Input id={`${id}-client-secret`} name="clientSecret" type="password" autoComplete="new-password"
                aria-describedby={`${id}-secret-help`} maxLength={1024} required={!settings.configured} disabled={busy !== null} />
            </div>
          </div>
          <p id={`${id}-secret-help`} className="text-sm text-muted-foreground">{settings.configured
            ? "Já existe um segredo cadastrado. Ele vence 180 dias após a criação. Se trocar o Client ID, troque também o Item ID de cada conexão."
            : "No Pluggy Passport, abra Acesso via API e copie o Client ID e o Client Secret."}</p>
          <Button type="submit" className="justify-self-start" disabled={busy !== null}>
            {busy === "credentials" ? "Salvando…" : "Salvar credenciais"}
          </Button>
        </form>
        {settings.configured && <>
          <section className="grid gap-3 border-t pt-4" aria-labelledby={`${id}-connections`}>
            <h3 id={`${id}-connections`} className="font-medium">Conexões</h3>
            <p className="text-sm text-muted-foreground">No Pluggy Passport, copie o Item ID de cada banco em Conexões na API.</p>
            {connectionsError && <Alert variant="destructive"><AlertDescription>Não foi possível carregar as conexões. Tente novamente.</AlertDescription></Alert>}
            <form onSubmit={addConnection} className="grid items-end gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)_auto]">
              <div className="grid min-w-0 gap-2">
                <Label htmlFor={`${id}-connection-name`}>Nome</Label>
                <Input id={`${id}-connection-name`} name="name" autoComplete="off" maxLength={200} required disabled={busy !== null} />
              </div>
              <div className="grid min-w-0 gap-2">
                <Label htmlFor={`${id}-item-id`}>Item ID</Label>
                <Input id={`${id}-item-id`} name="itemId" autoComplete="off" spellCheck={false}
                  autoCapitalize="none" maxLength={36} required disabled={busy !== null} />
              </div>
              <Button type="submit" variant="outline" className="justify-self-start" disabled={busy !== null}>
                {busy === "connection" ? "Adicionando…" : "Adicionar conexão"}
              </Button>
            </form>
            {connections.length > 0 && <form onSubmit={saveLinks} className="grid gap-3">
              <ul className="divide-y divide-border">
                {connections.map(connection => <li key={connection.id} className="grid gap-2 py-3">
                  <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                    <p className="min-w-0 break-words font-medium">{connection.name}</p>
                    <p className="text-sm text-muted-foreground">{connectionLabels[connection.status]}</p>
                  </div>
                  {connection.lastCollectedAt && <p className="text-sm text-muted-foreground">
                    Última coleta em <time dateTime={connection.lastCollectedAt}>{dateAndTime.format(new Date(connection.lastCollectedAt))}</time>
                  </p>}
                  {connection.accounts.length === 0 && <p className="text-sm text-muted-foreground">Nenhuma conta disponível nesta conexão.</p>}
                  {connection.accounts.map(external => {
                    const rowId = `${id}-${connection.id}-${external.externalAccountId}`;
                    const compatible = accounts.filter(account => !account.isArchived && (external.type === "credit_card"
                      ? account.type === "credit_card"
                      : account.type === "checking" || account.type === "savings"));
                    const canEdit = busy === null && (compatible.length > 0 || Boolean(external.linkedAccountId));
                    return <div key={rowId} className="grid min-w-0 gap-2">
                      <Label htmlFor={rowId} className="break-words">{external.name}<span className="sr-only"> no Marvin</span></Label>
                      <NativeSelect id={rowId} className="w-full" value={linkDrafts[rowId] ?? external.linkedAccountId ?? ""} disabled={!canEdit}
                        onChange={event => {
                          const accountId = event.currentTarget.value;
                          setLinkDrafts(previous => ({ ...previous, [rowId]: accountId }));
                        }}>
                        <NativeSelectOption value="">{compatible.length ? "Sem vínculo" : "Nenhuma conta compatível"}</NativeSelectOption>
                        {external.linkedAccountId && !compatible.some(account => account.id === external.linkedAccountId)
                          && <NativeSelectOption value={external.linkedAccountId}>Conta vinculada indisponível</NativeSelectOption>}
                        {compatible.map(account => <NativeSelectOption key={account.id} value={account.id}>{account.name}</NativeSelectOption>)}
                      </NativeSelect>
                      {external.unreadable.length > 0 && <UnreadableMovements rows={external.unreadable} />}
                    </div>;
                  })}
                  <details>
                    <summary className="min-h-11 cursor-pointer py-2.5 text-sm font-medium">Trocar Item ID ou remover</summary>
                    <div className="grid gap-3 pt-1">
                      <p className="text-sm text-muted-foreground">Os vínculos de contas desta conexão serão desfeitos. As movimentações já revisadas são mantidas.</p>
                      <div className="grid min-w-0 gap-2">
                        <Label htmlFor={`${id}-${connection.id}-item`}>Novo Item ID</Label>
                        <Input id={`${id}-${connection.id}-item`} form={`${id}-${connection.id}-replace`} name="itemId" autoComplete="off"
                          spellCheck={false} autoCapitalize="none" maxLength={36} required disabled={busy !== null} />
                      </div>
                      <div className="flex flex-wrap gap-2">
                        <Button type="submit" form={`${id}-${connection.id}-replace`} variant="outline" disabled={busy !== null}>Trocar Item ID</Button>
                        <Button type="button" variant="destructive" disabled={busy !== null} aria-label={`Remover conexão ${connection.name}`}
                          onClick={() => removeConnection(connection.id)}>Remover conexão</Button>
                      </div>
                    </div>
                  </details>
                </li>)}
              </ul>
              {connections.some(connection => connection.accounts.length > 0) &&
                <Button variant="outline" type="submit" className="justify-self-end" disabled={busy !== null || linkChanges.length === 0}>
                  {busy === "links" ? "Salvando…" : "Salvar vínculos"}
                </Button>}
            </form>}
            {connections.map(connection => <form key={connection.id} id={`${id}-${connection.id}-replace`} className="hidden"
              onSubmit={event => void replaceConnection(event, connection.id)} />)}
          </section>
          <section className="grid gap-3 border-t pt-4" aria-labelledby={`${id}-reconciliation`}>
            <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
              <h3 id={`${id}-reconciliation`} className="font-medium">Conciliação</h3>
              <p className="text-sm text-muted-foreground">{settings.reconciliationEnabled ? "Ativa" : "Pausada"}</p>
            </div>
            <p className="text-sm text-muted-foreground">{settings.lastRunAt
              ? <>Última conferência em <time dateTime={settings.lastRunAt}>{dateAndTime.format(new Date(settings.lastRunAt))}</time></>
              : "Nenhuma conferência realizada."}</p>
            {settings.reconciliationEnabled && settings.fromOn && <p className="text-sm text-muted-foreground">
              Conferência a partir de <time dateTime={settings.fromOn}>{formatDate(settings.fromOn)}</time>
            </p>}
            <form method="post" className="flex flex-wrap items-end gap-2" onSubmit={updateReconciliation}>
              {!settings.reconciliationEnabled && <div className="grid w-full gap-2 sm:w-auto">
                <Label htmlFor={`${id}-reconciliation-from`}>Data de início</Label>
                <Input id={`${id}-reconciliation-from`} type="date" name="fromOn" defaultValue={settings.fromOn ?? ""}
                  min={settings.fromOn && settings.fromOn < earliestStart ? settings.fromOn : earliestStart}
                  max={today} required disabled={busy !== null} aria-describedby={`${id}-reconciliation-help`} />
              </div>}
              <Button variant="outline" type="submit" className="self-start sm:self-auto" disabled={busy !== null}>
                {busy === "reconciliation" ? "Salvando…" : settings.reconciliationEnabled ? "Pausar conciliação" : "Ativar conciliação"}
              </Button>
              {settings.reconciliationEnabled && <Button type="button" disabled={busy !== null || !hasLinks}
                onClick={() => void perform("run", async () => syncNotice(await onRun()), "Não foi possível iniciar a conferência. Tente novamente.")}>
                {busy === "run" ? "Conferindo…" : "Conferir agora"}
              </Button>}
            </form>
            {settings.reconciliationEnabled && !hasLinks && <p className="text-sm text-muted-foreground">Vincule ao menos uma conta para conferir.</p>}
            {!settings.reconciliationEnabled && <p id={`${id}-reconciliation-help`} className="text-sm text-muted-foreground">
              A primeira conferência cobre até 90 dias.
            </p>}
          </section>
        </>}
        {notice && <Alert role={notice.error ? "alert" : "status"} variant={notice.error ? "destructive" : "default"}>
          <AlertDescription>{notice.text}</AlertDescription>
        </Alert>}
      </>}
    </CardContent>
  </Card>;
}
