"use client";

import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import {
  inviteParticipantSchema, spaceNameInputSchema, spaceParticipantsSchema,
  type Space, type SpaceParticipants, type SpacesOverview,
} from "@finance/contracts";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { spaceLabel, switchSpace } from "./active-space";
import { useWorkspaceClient } from "./workspace-client";
import { spaceRoleLabels } from "./workspace-spaces";

const day = new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", dateStyle: "short" });
const rowClass = "flex flex-wrap items-center justify-between gap-3 py-3";

export function SpaceSettings({ overview, current, csrf, reloadToken, onChanged }: {
  overview: SpacesOverview; current: Space; csrf: string; reloadToken: number; onChanged: () => void;
}) {
  const { request } = useWorkspaceClient();
  const id = useId();
  const busyRef = useRef(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ text: string; error: boolean } | null>(null);
  const [participants, setParticipants] = useState<SpaceParticipants | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [revision, setRevision] = useState(0);
  const [confirming, setConfirming] = useState<{ userId: string; action: "remove" | "demote" } | null>(null);
  const manages = current.role === "owner";
  const base = `/api/spaces/${current.id}`;

  useEffect(() => {
    const controller = new AbortController();
    request(`${base}/members`, { cache: "no-store", signal: controller.signal }).then(async response => {
      if (!response.ok) throw new Error("Could not load participants");
      const data = spaceParticipantsSchema.parse((await response.json()).data);
      if (controller.signal.aborted) return;
      setParticipants(data);
      setLoadError(false);
    }).catch(() => { if (!controller.signal.aborted) setLoadError(true); });
    return () => controller.abort();
  }, [base, reloadToken, request, revision]);

  async function run(path: string, method: "POST" | "PATCH" | "DELETE", body: unknown, success: string, done?: () => void) {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setNotice(null);
    try {
      const response = await request(path, {
        method, headers: { "x-csrf-token": csrf, ...(body === undefined ? {} : { "content-type": "application/json" }) },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      if (!response.ok) {
        const result = await response.json().catch(() => null);
        setNotice({ text: result?.error?.message ?? "Não foi possível salvar. Tente novamente.", error: true });
        return;
      }
      setNotice({ text: success, error: false });
      setConfirming(null);
      setRevision(value => value + 1);
      onChanged();
      done?.();
    } catch {
      setNotice({ text: "Falha de conexão. Confira a lista antes de tentar novamente.", error: true });
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  function submitName(event: FormEvent<HTMLFormElement>, path: string, method: "POST" | "PATCH", success: string) {
    event.preventDefault();
    const form = event.currentTarget;
    const input = spaceNameInputSchema.safeParse({ name: new FormData(form).get("name") });
    if (!input.success) return setNotice({ text: "Informe um nome com até 80 caracteres.", error: true });
    void run(path, method, input.data, success, () => { if (method === "POST") form.reset(); });
  }

  function invite(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const input = inviteParticipantSchema.safeParse({ username: data.get("username"), role: data.get("role") });
    if (!input.success) return setNotice({ text: "Informe um usuário válido.", error: true });
    void run(`${base}/invitations`, "POST", input.data, "Convite criado. Se este usuário existir, ele verá o convite ao entrar.", () => form.reset());
  }

  return <Card id="espacos" className="mb-4 scroll-mt-20">
    <CardHeader>
      <CardTitle><h2>Espaços financeiros</h2></CardTitle>
      <CardDescription>Cada espaço tem suas próprias contas, lançamentos e relatórios. Só quem participa dele tem acesso.</CardDescription>
    </CardHeader>
    <CardContent className="grid gap-6">
      {notice && <Alert role={notice.error ? "alert" : "status"} variant={notice.error ? "destructive" : "default"}><AlertDescription>{notice.text}</AlertDescription></Alert>}

      {overview.invitations.length > 0 && <section aria-labelledby={`${id}-received`}>
        <h3 id={`${id}-received`} className="font-medium">Convites recebidos</h3>
        <ul className="divide-y divide-border">{overview.invitations.map(invitation => <li key={invitation.id} className={rowClass}>
          <div className="min-w-0"><p className="font-medium [overflow-wrap:anywhere]">{invitation.spaceName}</p>
            <p className="text-xs text-muted-foreground [overflow-wrap:anywhere]">{spaceRoleLabels[invitation.role]} · Convite de {invitation.invitedBy} · Expira em {day.format(new Date(invitation.expiresAt))}</p></div>
          <div className="flex gap-2">
            <Button disabled={busy} aria-label={`Aceitar convite para ${invitation.spaceName}`} onClick={() => void run(`/api/spaces/invitations/${invitation.id}`, "POST", { accept: true }, `Você agora participa de ${invitation.spaceName}.`)}>Aceitar</Button>
            <Button variant="outline" disabled={busy} aria-label={`Recusar convite para ${invitation.spaceName}`} onClick={() => void run(`/api/spaces/invitations/${invitation.id}`, "POST", { accept: false }, "Convite recusado.")}>Recusar</Button>
          </div>
        </li>)}</ul>
      </section>}

      <section aria-labelledby={`${id}-spaces`}>
        <h3 id={`${id}-spaces`} className="font-medium">Seus espaços</h3>
        <ul className="divide-y divide-border">{overview.spaces.map(space => <li key={space.id} className={rowClass}>
          <div className="min-w-0"><p className="font-medium [overflow-wrap:anywhere]">{spaceLabel(space)}</p>
            <p className="text-xs text-muted-foreground">{spaceRoleLabels[space.role]} · {space.memberCount === 1 ? "1 participante" : `${space.memberCount} participantes`}</p></div>
          {space.id === current.id ? <Badge variant="secondary">Em uso</Badge>
            : <Button variant="outline" disabled={busy} aria-label={`Usar ${spaceLabel(space)}`} onClick={() => switchSpace(space.id)}>Usar</Button>}
        </li>)}</ul>
        <form className="mt-2 flex flex-wrap items-end gap-3" onSubmit={event => submitName(event, "/api/spaces", "POST", "Espaço criado.")}>
          <div className="grid w-full min-w-0 gap-2 sm:w-64"><Label htmlFor={`${id}-new`}>Novo espaço</Label>
            <Input id={`${id}-new`} name="name" required maxLength={80} disabled={busy} autoComplete="off" placeholder="Ex.: Casa" /></div>
          <Button type="submit" variant="outline" disabled={busy}>Criar espaço</Button>
        </form>
      </section>

      <section aria-labelledby={`${id}-members`} className="border-t pt-5">
        <h3 id={`${id}-members`} className="font-medium [overflow-wrap:anywhere]">Participantes de {current.name}</h3>
        {loadError && <p role="status" className="mt-2 text-sm text-destructive">Não foi possível carregar os participantes. <Button variant="link" className="h-auto p-0" onClick={() => setRevision(value => value + 1)}>Tentar novamente</Button></p>}
        {!participants && !loadError && <p role="status" className="mt-2 text-sm text-muted-foreground">Carregando participantes…</p>}
        {participants && <ul className="divide-y divide-border">{participants.members.map(member => {
          const leaving = !manages;
          const removable = member.role !== "owner" && (manages || member.userId === participants.viewerId);
          return <li key={member.userId} className={rowClass}>
            <div className="min-w-0"><p className="font-medium [overflow-wrap:anywhere]">{member.username}</p>
              <p className="text-xs text-muted-foreground">{spaceRoleLabels[member.role]}</p></div>
            {removable && <div className="flex flex-wrap items-center gap-2">
              {confirming?.userId === member.userId ? confirming.action === "demote" ? <>
                <span className="max-w-72 text-sm">Passar para somente leitura? A conciliação Pluggy desta pessoa neste espaço será desligada.</span>
                <Button disabled={busy} onClick={() => void run(`${base}/members/${member.userId}`, "PATCH", { role: "viewer" }, "Permissão alterada.")}>Confirmar</Button>
                <Button variant="ghost" disabled={busy} onClick={() => setConfirming(null)}>Cancelar</Button>
              </> : <>
                <span className="text-sm">{leaving ? "Sair e perder o acesso?" : "Remover o acesso agora?"}</span>
                <Button variant="destructive" disabled={busy} onClick={() => void run(`${base}/members/${member.userId}`, "DELETE", undefined, "Acesso removido.", () => { if (leaving) switchSpace(null); })}>{leaving ? "Sair" : "Remover"}</Button>
                <Button variant="ghost" disabled={busy} onClick={() => setConfirming(null)}>Cancelar</Button>
              </> : <>
                {manages && <NativeSelect aria-label={`Permissão de ${member.username}`} value={member.role} disabled={busy}
                  onChange={event => {
                    if (event.target.value === "viewer") setConfirming({ userId: member.userId, action: "demote" });
                    else void run(`${base}/members/${member.userId}`, "PATCH", { role: "editor" }, "Permissão alterada.");
                  }}><RoleOptions /></NativeSelect>}
                <Button variant="outline" disabled={busy} aria-label={leaving ? `Sair de ${current.name}` : `Remover ${member.username}`} onClick={() => setConfirming({ userId: member.userId, action: "remove" })}>{leaving ? "Sair do espaço" : "Remover"}</Button>
              </>}
            </div>}
          </li>;
        })}{participants.invitations.map(invitation => <li key={invitation.id} className={rowClass}>
          <div className="min-w-0"><p className="font-medium [overflow-wrap:anywhere]">{invitation.username}</p>
            <p className="text-xs text-muted-foreground">Convite pendente · {spaceRoleLabels[invitation.role]} · Expira em {day.format(new Date(invitation.expiresAt))}</p></div>
          <Button variant="outline" disabled={busy} aria-label={`Cancelar convite de ${invitation.username}`} onClick={() => void run(`${base}/invitations/${invitation.id}`, "DELETE", undefined, "Convite cancelado.")}>Cancelar convite</Button>
        </li>)}</ul>}
        {manages && <div className="mt-2 grid gap-5">
          <form className="flex flex-wrap items-end gap-3" onSubmit={invite}>
            <div className="grid w-full min-w-0 gap-2 sm:w-56"><Label htmlFor={`${id}-user`}>Convidar usuário</Label>
              <Input id={`${id}-user`} name="username" required maxLength={64} disabled={busy} autoComplete="off" autoCapitalize="none" spellCheck={false} /></div>
            <div className="grid gap-2"><Label htmlFor={`${id}-role`}>Permissão</Label>
              <NativeSelect id={`${id}-role`} name="role" defaultValue="editor" disabled={busy}><RoleOptions /></NativeSelect></div>
            <Button type="submit" disabled={busy}>Convidar</Button>
          </form>
          <form key={current.name} className="flex flex-wrap items-end gap-3" onSubmit={event => submitName(event, base, "PATCH", "Nome alterado.")}>
            <div className="grid w-full min-w-0 gap-2 sm:w-64"><Label htmlFor={`${id}-name`}>Nome deste espaço</Label>
              <Input id={`${id}-name`} name="name" required maxLength={80} defaultValue={current.name} disabled={busy} autoComplete="off" /></div>
            <Button type="submit" variant="outline" disabled={busy}>Renomear</Button>
          </form>
        </div>}
        <p className="mt-5 text-xs text-muted-foreground">Identificador: <code className="select-all [overflow-wrap:anywhere]">{current.id}</code></p>
      </section>
    </CardContent>
  </Card>;
}

function RoleOptions() {
  return <>
    <NativeSelectOption value="editor">{spaceRoleLabels.editor}</NativeSelectOption>
    <NativeSelectOption value="viewer">{spaceRoleLabels.viewer}</NativeSelectOption>
  </>;
}
