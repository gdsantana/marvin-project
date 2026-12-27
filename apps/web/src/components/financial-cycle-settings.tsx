"use client";

import { useWorkspaceClient } from "./workspace-client";

import { useEffect, useState } from "react";
import { loadContracts } from "@/lib/contract-schemas";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { financialReportPeriod, formatDate } from "./finance-format";
import type { AccountOption } from "./workspace-types";

export function FinancialCycleSettings({ startDay, accounts, disabled, saving, onSave }: {
  startDay: number;
  accounts: AccountOption[];
  disabled: boolean;
  saving: boolean;
  onSave: (day: number) => void;
}) {
  const { request } = useWorkspaceClient();
  const [day, setDay] = useState(String(startDay));
  const [cardId, setCardId] = useState("");
  const [closingDay, setClosingDay] = useState<number | null>(null);
  const [loadError, setLoadError] = useState(false);
  const cards = accounts.filter(account => account.type === "credit_card" && !account.isArchived);
  const loading = Boolean(cardId && closingDay === null && !loadError);
  const startsOn = Number(day), validDay = Number.isInteger(startsOn) && startsOn >= 1 && startsOn <= 31;
  const preview = validDay ? financialReportPeriod("month", startsOn) : null;

  useEffect(() => {
    if (!cardId) return;
    const controller = new AbortController();
    request(`/api/v1/cards/settings?accountId=${encodeURIComponent(cardId)}`, { cache: "no-store", signal: controller.signal })
      .then(async response => {
        if (!response.ok) throw new Error("Could not load card settings");
        const { closingDay } = (await loadContracts()).creditCardSettingsSchema.parse((await response.json()).data);
        if (controller.signal.aborted) return;
        setClosingDay(closingDay);
        setDay(String(closingDay % 31 + 1));
      })
      .catch(() => { if (!controller.signal.aborted) setLoadError(true); });
    return () => controller.abort();
  }, [cardId]);

  function selectCard(id: string) {
    setCardId(id);
    setClosingDay(null);
    setLoadError(false);
  }

  return <Card className="mb-4">
    <CardHeader>
      <CardTitle><h2>Ciclo financeiro</h2></CardTitle>
      <CardDescription>Escolha o dia que inicia cada mês financeiro na Home.</CardDescription>
    </CardHeader>
    <CardContent>
      <form className="grid gap-3" onSubmit={event => {
        event.preventDefault();
        if (validDay && !disabled && !loading) onSave(startsOn);
      }}>
        <div className="flex flex-wrap items-end gap-3">
          <div className="grid w-full min-w-0 gap-2 sm:w-56">
            <Label htmlFor="cycle-card">Usar fechamento de um cartão</Label>
            <NativeSelect id="cycle-card" className="w-full" value={cardId} disabled={disabled || !cards.length} onChange={event => selectCard(event.target.value)}>
              <NativeSelectOption value="">{cards.length ? "Definir manualmente" : "Nenhum cartão disponível"}</NativeSelectOption>
              {cards.map(card => <NativeSelectOption key={card.id} value={card.id}>{card.name}</NativeSelectOption>)}
            </NativeSelect>
          </div>
          <div className="grid gap-2">
            <Label htmlFor="cycle-start-day">Dia de início</Label>
            <Input id="cycle-start-day" name="cycleStartDay" type="number" inputMode="numeric" min={1} max={31} value={day}
              onChange={event => { selectCard(""); setDay(event.target.value); }}
              required disabled={disabled || loading} className="w-24" />
          </div>
          <Button type="submit" disabled={disabled || loading || !validDay}>{saving ? "Salvando…" : "Salvar ciclo"}</Button>
        </div>
        <div role="status" className="text-sm text-muted-foreground">
          {loading ? <p>Consultando o fechamento do cartão…</p>
            : loadError ? <p className="text-destructive">Não foi possível consultar o fechamento. Escolha outro cartão ou informe o dia manualmente.</p>
            : closingDay !== null && <p>Fechamento no dia {closingDay}. Confira a sugestão antes de salvar.</p>}
          {!loading && preview && <p>Prévia do ciclo de <time dateTime={preview.from}>{formatDate(preview.from)}</time> a <time dateTime={preview.to}>{formatDate(preview.to)}</time></p>}
        </div>
      </form>
    </CardContent>
  </Card>;
}
