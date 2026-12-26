"use client";

import { Tooltip } from "@base-ui/react/tooltip";
import { ChevronLeftIcon, ChevronRightIcon } from "lucide-react";
import { useId, useRef, useState } from "react";
import { NativeSelect, NativeSelectOptGroup, NativeSelectOption } from "@/components/ui/native-select";
import { DateRangeDialog, type DateRange } from "./date-range-select";
import { financialReportPeriod, formatDate, formatReportMonth, offsetReportMonth, reportPeriod, type ReportMonth, type ReportRange } from "./finance-format";

type PeriodSelectProps = { label?: string; datesTooltip?: boolean } & (
  | { range: ReportRange; setRange: (range: ReportRange) => void; allowCustom?: false; cycleStartDay?: number }
  | { range: ReportRange | DateRange; setRange: (range: ReportRange | DateRange) => void; allowCustom: true }
);

export function DashboardPeriodSelect({ label = "Período do resumo", datesTooltip = false, ...props }: PeriodSelectProps) {
  const [customOpen, setCustomOpen] = useState(false);
  const selectRef = useRef<HTMLSelectElement>(null);
  const datesId = useId();
  const now = new Date();
  const cycleStartDay = props.allowCustom ? undefined : props.cycleStartDay;
  const financial = cycleStartDay !== undefined;
  const getPeriod = (range: ReportRange) => financial ? financialReportPeriod(range, cycleStartDay, now) : reportPeriod(range, now);
  const range = typeof props.range === "string" ? props.range : "custom";
  const custom = typeof props.range === "object" ? props.range : null;
  const period = typeof props.range === "string" ? getPeriod(props.range) : props.range;
  const { from, to } = period;
  const currentPeriod = getPeriod("month");
  const currentMonth = financial ? currentPeriod.to : currentPeriod.from;
  const anchor = range === "year" ? currentMonth : financial ? to : from;
  const presets: ReportRange[] = financial ? ["month", "last-month"] : ["month", "last-month", "year"];
  const periods = range === "custom" || presets.includes(range) ? presets : [range, ...presets];
  const arrowClass = "inline-flex size-(--control-height) shrink-0 items-center justify-center rounded-lg text-muted-foreground hover:bg-background hover:text-foreground disabled:opacity-35 disabled:hover:bg-transparent";

  function selectMonth(month: ReportMonth) {
    if (month === offsetReportMonth(currentMonth, 0)) props.setRange("month");
    else if (month === offsetReportMonth(currentMonth, -1)) props.setRange("last-month");
    else props.setRange(month);
  }

  const navigation = <div role="group" aria-label="Navegação por período" className="flex shrink-0 items-center gap-0.5 rounded-lg bg-muted">
    <button type="button" aria-label={financial ? "Ciclo anterior" : "Mês anterior"} className={arrowClass} disabled={Boolean(custom) || anchor.slice(0, 7) <= "0001-01"} onClick={() => selectMonth(offsetReportMonth(anchor, -1))}>
      <ChevronLeftIcon className="size-3.5" aria-hidden="true" />
    </button>
    <NativeSelect ref={selectRef} className={`${custom ? "w-24 min-[360px]:w-28" : "w-20 min-[360px]:w-24"} [&>svg]:hidden [&>select]:border-transparent [&>select]:bg-transparent [&>select]:px-1 [&>select]:justify-center [&>select]:text-center [&>select]:text-sm [&>select]:font-medium [&>select:hover]:bg-background`} aria-label={label} aria-describedby={datesId} title={custom ? `${formatDate(from)} a ${formatDate(to)}` : undefined} value={range} onChange={event => {
      const value = event.target.value;
      if (value === "edit-custom") setCustomOpen(true);
      else if (value !== "custom") props.setRange(value as ReportRange);
    }}>
      {custom && <NativeSelectOptGroup label={`${formatDate(from)} a ${formatDate(to)}`}><NativeSelectOption value="custom">{formatCustomPeriod(custom)}</NativeSelectOption></NativeSelectOptGroup>}
      {periods.map(value => {
        const period = getPeriod(value);
        const label = value === "year" ? `Ano ${period.from.slice(0, 4)}` : formatReportMonth(financial ? period.to : period.from);
        return <NativeSelectOptGroup key={value} label={`${formatDate(period.from)} a ${formatDate(period.to)}`}><NativeSelectOption value={value}>{label}</NativeSelectOption></NativeSelectOptGroup>;
      })}
      {props.allowCustom && <NativeSelectOption value="edit-custom">Período personalizado…</NativeSelectOption>}
    </NativeSelect>
    <button type="button" aria-label={financial ? "Próximo ciclo" : "Próximo mês"} className={arrowClass} disabled={Boolean(custom) || (financial ? anchor.slice(0, 7) >= "9999-12" : anchor >= currentMonth)} onClick={() => selectMonth(offsetReportMonth(anchor, 1))}>
      <ChevronRightIcon className="size-3.5" aria-hidden="true" />
    </button>
  </div>;
  return <>
    {datesTooltip ? <Tooltip.Root>
      <Tooltip.Trigger render={navigation} delay={350} />
      <Tooltip.Portal>
        <Tooltip.Positioner side="bottom" sideOffset={6} className="z-50">
          <Tooltip.Popup role="tooltip" className="rounded-lg border bg-popover px-2.5 py-1.5 text-xs whitespace-nowrap text-popover-foreground shadow-sm tabular-nums">
            {formatDate(from)} a {formatDate(to)}
          </Tooltip.Popup>
        </Tooltip.Positioner>
      </Tooltip.Portal>
    </Tooltip.Root> : navigation}
    <span id={datesId} aria-live="polite" className="sr-only"><time dateTime={from}>{formatDate(from)}</time> a <time dateTime={to}>{formatDate(to)}</time></span>
    {props.allowCustom && <DateRangeDialog open={customOpen} onOpenChange={setCustomOpen} value={period} onChange={props.setRange} finalFocus={selectRef} />}
  </>;
}

function formatCustomPeriod({ from, to }: DateRange) {
  if (from === to) return formatDate(from);
  if (from.slice(0, 7) === to.slice(0, 7)) {
    const month = formatReportMonth(from).split(" ")[0]?.toLocaleLowerCase("pt-BR");
    return `${from.slice(-2)}–${to.slice(-2)} ${month}`;
  }
  return `${formatDate(from).slice(0, 5)}–${formatDate(to).slice(0, 5)}`;
}
