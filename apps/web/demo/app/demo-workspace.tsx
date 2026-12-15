"use client";

import { useEffect, useRef, useState } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import Link from "next/link";
import Image from "next/image";
import {
  ArrowUpIcon, BotIcon, ChartPieIcon, CreditCardIcon, FlaskConicalIcon, ReceiptTextIcon,
  RotateCcwIcon, ShoppingBasketIcon, UtensilsIcon,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { Workspace } from "@/components/workspace";
import { WorkspaceClientContext } from "@/components/workspace-client";
import { workspaceRoute } from "@/components/workspace-route-data";
import { createDemo, prompts, type Demo, type Prompt } from "../session";

const lifetime = 30 * 60 * 1000;
const restart = () => window.location.assign("/demo/");

export function DemoWorkspace() {
  const route = workspaceRoute(usePathname());
  const account = useSearchParams().get("account");
  const [demo, setDemo] = useState<Demo>();
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const expires = Date.now() + lifetime;
    const check = () => { if (Date.now() >= expires) restart(); };
    const timer = setTimeout(restart, lifetime);
    document.addEventListener("visibilitychange", check);
    createDemo().then(setDemo).catch(() => setFailed(true));
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", check);
    };
  }, []);

  if (failed) return <main className="p-6">Não foi possível abrir a demonstração. <Button onClick={restart}>Tentar novamente</Button></main>;
  if (!route) return null;
  if (!demo) return <p role="status" className="p-6">Preparando a demonstração…</p>;
  return <WorkspaceClientContext.Provider value={demo.client}>
    <div className="sticky top-0 z-40 flex h-14 items-center gap-1 border-b border-primary/20 bg-[#0b211c] px-3 sm:gap-3 sm:px-6">
      <FlaskConicalIcon className="hidden size-4 text-primary sm:block" />
      <div className="mr-auto text-xs sm:flex sm:items-center sm:gap-3 sm:text-sm">
        <strong className="font-medium text-primary">Demonstração</strong>
        <p className="text-foreground/80">Dados fictícios<span className="hidden min-[360px]:inline"> · 30 min</span><span className="hidden lg:inline"> · Recarregar a página restaura os dados</span></p>
      </div>
      <Button variant="ghost" aria-label="Restaurar dados da demo" title="Restaurar dados da demo" onClick={restart}>
        <RotateCcwIcon /><span className="hidden sm:inline">Restaurar</span>
      </Button>
      <Hermes demo={demo} />
    </div>
    <Workspace {...route} accountId={route.section === "accounts" ? account ?? undefined : undefined} />
  </WorkspaceClientContext.Provider>;
}

type Exchange = { prompt: Prompt; text: string; href?: string; label?: string };

const suggestions = [
  ["supermarket", "Mercado · R$ 150", ShoppingBasketIcon],
  ["food", "Alimentação", UtensilsIcon],
  ["bill", "Próxima fatura", ReceiptTextIcon],
  ["installments", "Compra em 6×", CreditCardIcon],
  ["summary", "Resumo do mês", ChartPieIcon],
] as const;

function Hermes({ demo }: { demo: Demo }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [history, setHistory] = useState<Exchange[]>([]);
  const [draft, setDraft] = useState<Prompt | null>(null);
  const log = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (open && log.current) log.current.scrollTop = log.current.scrollHeight;
  }, [history, open]);

  async function send() {
    if (!draft || busy) return;
    const prompt = draft;
    setDraft(null);
    setBusy(true);
    try {
      const answer = await demo.ask(prompt, crypto.randomUUID());
      setHistory(previous => [...previous, { prompt, ...answer }]);
    } catch {
      setHistory(previous => [...previous, { prompt, text: "Não consegui concluir a simulação. Tente novamente." }]);
    } finally { setBusy(false); }
  }

  return <Dialog open={open} onOpenChange={setOpen}>
    <DialogTrigger render={<Button className="rounded-md bg-primary text-primary-foreground hover:bg-primary/90" />}>
      <BotIcon /><span className="hidden sm:inline">Conversar com</span> Hermes
    </DialogTrigger>
    <DialogContent className="top-auto bottom-4 flex translate-y-0 flex-col gap-0 rounded-lg bg-card p-0 sm:right-6 sm:bottom-6 sm:left-auto sm:max-w-md sm:translate-x-0">
      <div className="flex shrink-0 items-center gap-3 border-b bg-popover py-3 pr-14 pl-4">
        <Image src="/assets/flow/hermesagent.svg" alt="" width={32} height={32} />
        <div><DialogTitle>Hermes Agent</DialogTitle><DialogDescription className="mt-1 text-xs">Simulação local · Dados fictícios</DialogDescription></div>
      </div>
      <div ref={log} role="log" aria-label="Conversa com Hermes" className="min-h-28 max-h-[45dvh] space-y-4 overflow-y-auto overscroll-contain p-3 sm:p-4">
        <p className="w-fit max-w-[88%] rounded-xl rounded-bl-sm bg-muted px-3 py-2">Olá, Guilherme! O que você quer consultar ou registrar hoje?</p>
        {history.map(({ prompt, text, href, label }, index) => <div key={index} className="space-y-2">
          <p className="ml-auto w-fit max-w-[88%] rounded-xl rounded-br-sm bg-primary/15 px-3 py-2 text-primary">
            <span className="sr-only">Você disse </span>{prompts[prompt]}
          </p>
          <div className="w-fit max-w-[88%] rounded-xl rounded-bl-sm bg-muted px-3 py-2">
            <p><span className="sr-only">Hermes respondeu </span>{text}</p>
            {href && <Link href={href} onClick={() => setOpen(false)} className="mt-1 inline-block font-medium text-primary hover:underline">{label} →</Link>}
          </div>
        </div>)}
      </div>
      <div className="shrink-0 space-y-3 border-t bg-popover p-3">
        <div role="group" aria-label="Mensagens sugeridas" className="flex flex-wrap gap-1.5">
          {suggestions.map(([prompt, label, Icon]) => <Button key={prompt} variant="outline" size="sm"
            className="min-h-10 gap-1.5 rounded-full bg-transparent px-2.5 text-xs font-normal hover:border-primary/60 aria-pressed:border-primary aria-pressed:bg-primary/10 aria-pressed:text-primary"
            disabled={busy} title={prompts[prompt]} aria-pressed={draft === prompt}
            onClick={() => {
              setDraft(draft === prompt ? null : prompt);
              field.current?.focus({ preventScroll: true });
            }}>
            <Icon className="size-3.5 text-primary" />{label}
          </Button>)}
        </div>
        <form className="flex items-center gap-1 rounded-2xl border bg-background p-1.5 focus-within:border-primary focus-within:ring-1 focus-within:ring-primary"
          onSubmit={event => { event.preventDefault(); void send(); }}>
          <Textarea ref={field} readOnly rows={draft ? 2 : 1} value={draft ? prompts[draft] : ""}
            aria-label="Mensagem para Hermes" placeholder="Escolha uma sugestão acima"
            className="min-h-0 min-w-0 resize-none border-0 px-2 py-0 text-sm leading-5 shadow-none focus-visible:ring-0 focus-visible:outline-none! dark:bg-transparent"
            onKeyDown={event => {
              if (event.key === "Enter") {
                event.preventDefault();
                event.currentTarget.form?.requestSubmit();
              }
            }} />
          <Button type="submit" size="icon" aria-label="Enviar mensagem" disabled={!draft || busy}
            className="rounded-full bg-primary text-primary-foreground hover:bg-primary/90 disabled:bg-secondary disabled:text-muted-foreground disabled:opacity-100">
            <ArrowUpIcon className="size-5" />
          </Button>
        </form>
      </div>
    </DialogContent>
  </Dialog>;
}
