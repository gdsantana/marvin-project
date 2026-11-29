"use client";

import { useState, type RefObject } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";

export type DateRange = { from: string; to: string };

export function DateRangeDialog({ open, onOpenChange, value, onChange, finalFocus }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  value: DateRange;
  onChange: (value: DateRange) => void;
  finalFocus: RefObject<HTMLSelectElement | null>;
}) {
  return <Dialog open={open} onOpenChange={onOpenChange}>
    <DialogContent finalFocus={finalFocus}>
      <DateRangeForm value={value} onChange={onChange} close={() => onOpenChange(false)} />
    </DialogContent>
  </Dialog>;
}

function DateRangeForm({ value, onChange, close }: { value: DateRange; onChange: (value: DateRange) => void; close: () => void }) {
  const [draft, setDraft] = useState(value);

  return <form className="grid gap-5" onSubmit={event => {
    event.preventDefault();
    if (!draft.from || !draft.to || draft.from > draft.to) return;
    onChange(draft);
    close();
  }}>
    <DialogHeader>
      <DialogTitle>Período personalizado</DialogTitle>
      <DialogDescription>Defina as datas de início e fim da consulta.</DialogDescription>
    </DialogHeader>
    <div className="grid gap-3 sm:grid-cols-2">
      <label className="grid min-w-0 gap-2 text-sm">Data de início
        <input required type="date" lang="pt-BR" value={draft.from} max={draft.to || undefined} onChange={event => setDraft(current => ({ ...current, from: event.target.value }))} className="min-h-11 min-w-0 w-full rounded-lg border border-input bg-background px-3 text-base focus-visible:outline-2 focus-visible:outline-ring" />
      </label>
      <label className="grid min-w-0 gap-2 text-sm">Data de fim
        <input required type="date" lang="pt-BR" value={draft.to} min={draft.from || undefined} onChange={event => setDraft(current => ({ ...current, to: event.target.value }))} className="min-h-11 min-w-0 w-full rounded-lg border border-input bg-background px-3 text-base focus-visible:outline-2 focus-visible:outline-ring" />
      </label>
    </div>
    <DialogFooter>
      <Button type="button" variant="outline" onClick={close}>Cancelar</Button>
      <Button type="submit" disabled={!draft.from || !draft.to || draft.from > draft.to}>Aplicar período</Button>
    </DialogFooter>
  </form>;
}
