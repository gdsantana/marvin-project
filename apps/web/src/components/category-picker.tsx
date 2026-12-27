"use client";

import { createContext, useContext, useEffect, useId, useRef, useState, type ReactNode } from "react";
import type { CreateCategoryInput } from "@finance/contracts";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { categoryPath } from "./category-path";
import type { CategoryOption } from "./workspace-types";

export const CategoryCreationContext = createContext<((input: CreateCategoryInput, key: string) => Promise<CategoryOption>) | null>(null);

export function CategoryPicker({ categories, type, name = "categoryId", label = "Categoria", defaultValue = "", disabled = false, action }: {
  categories: CategoryOption[]; type: "income" | "expense"; name?: string; label?: string; defaultValue?: string; disabled?: boolean; action?: ReactNode;
}) {
  const createCategory = useContext(CategoryCreationContext);
  const id = useId();
  const selectRef = useRef<HTMLSelectElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const parentRef = useRef<HTMLSelectElement>(null);
  const inFlight = useRef(false);
  const request = useRef<{ signature: string; key: string } | null>(null);
  const [value, setValue] = useState(defaultValue);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const available = categories.filter(category => !category.isArchived && category.type === type);

  useEffect(() => {
    if (!open) return;
    nameRef.current?.focus();
    panelRef.current?.scrollIntoView({ block: "nearest" });
  }, [open]);
  // The form around this could otherwise be sent with the previous category while the new one is being created.
  useEffect(() => { selectRef.current?.setCustomValidity(busy ? "Aguarde a criação da categoria." : ""); }, [busy]);
  function close() {
    setOpen(false);
    selectRef.current?.focus();
  }

  async function save() {
    if (!createCategory || inFlight.current) return;
    const input = { name: nameRef.current?.value.trim() ?? "", type, parentId: parentRef.current?.value || null };
    if (!input.name) { setError("Informe o nome da categoria."); nameRef.current?.focus(); return; }
    const existing = available.find(category => category.name.trim().toLocaleLowerCase("pt-BR") === input.name.toLocaleLowerCase("pt-BR") && (category.parentId ?? null) === input.parentId);
    if (existing) { setValue(existing.id); close(); return; }
    const signature = JSON.stringify(input);
    if (request.current?.signature !== signature) request.current = { signature, key: crypto.randomUUID() };
    inFlight.current = true; setBusy(true); setError("");
    try {
      const category = await createCategory(input, request.current.key);
      setValue(category.id); request.current = null; close();
    } catch { setError("Não foi possível criar a categoria. Tente novamente."); }
    finally { inFlight.current = false; setBusy(false); }
  }

  return <FieldGroup className="gap-2">
    <Field>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <NativeSelect ref={selectRef} id={id} name={name} value={value} disabled={disabled} onChange={event => setValue(event.target.value)} className="w-full">
        <option value="">Sem categoria</option>
        {available.map(category => <option key={category.id} value={category.id}>{categoryPath(category, categories)}</option>)}
      </NativeSelect>
    </Field>
    {(createCategory || action) && <div className="flex flex-wrap items-center gap-x-2">
    {createCategory && <Button type="button" variant="ghost" disabled={disabled || busy} aria-expanded={open} className="self-start" onClick={() => { setError(""); setOpen(!open); }}>Criar categoria</Button>}
    {action}
    </div>}
    {/* Inside the transaction form, not over it: the fields have no name, so they stay out of what the form sends. */}
    {open && <div ref={panelRef} role="group" aria-label="Criar categoria" aria-busy={busy} className="scroll-my-4 rounded-lg border p-3" onChange={event => event.stopPropagation()}>
      <FieldGroup className="gap-3">
        <Field><FieldLabel htmlFor={`${id}-name`}>Nome da categoria</FieldLabel><Input ref={nameRef} id={`${id}-name`} enterKeyHint="done" autoComplete="off" disabled={busy} onKeyDown={event => {
          if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
          event.preventDefault();
          void save();
        }} /></Field>
        <Field><FieldLabel htmlFor={`${id}-parent`}>Categoria superior</FieldLabel><NativeSelect ref={parentRef} id={`${id}-parent`} disabled={busy} className="w-full"><option value="">Sem categoria superior</option>{available.map(category => <option key={category.id} value={category.id}>{categoryPath(category, categories)}</option>)}</NativeSelect></Field>
        <FieldDescription>{type === "income" ? "Receita" : "Despesa"}. A categoria fica salva mesmo se você cancelar a transação.</FieldDescription>
        {error && <Alert variant="destructive" role="alert"><AlertDescription>{error}</AlertDescription></Alert>}
        <div className="flex flex-wrap gap-2"><Button type="button" variant="outline" disabled={busy} onClick={close}>Cancelar</Button><Button type="button" className="flex-1 sm:flex-none" disabled={busy} onClick={() => void save()}>{busy ? "Criando…" : "Criar e selecionar"}</Button></div>
      </FieldGroup>
    </div>}
  </FieldGroup>;
}
