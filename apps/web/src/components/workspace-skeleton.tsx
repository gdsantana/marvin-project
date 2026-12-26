import { cn } from "@/lib/utils";
import { Skeleton } from "@/components/ui/skeleton";

/** Applied to content that replaces a skeleton, so the swap reads as a fade. */
export const loadedFade = "animate-in fade-in-0 duration-200";

/** Mirrors the plot area of MonthlyFinanceChart: value axis, grid, two lines, month labels and legend. */
export function LineChartSkeleton() {
  return <div role="status" className="relative h-64 lg:h-72">
    <span className="sr-only">Carregando gráfico</span>
    <div aria-hidden="true" className="absolute inset-x-2 top-3 bottom-[58px] flex flex-col justify-between">
      {[0, 1, 2, 3, 4].map(line => <div key={line} className="flex h-0 items-center gap-3.5">
        <div className="flex w-[52px] shrink-0 justify-end"><Skeleton className={line === 4 ? "h-2.5 w-2" : "h-2.5 w-12"} /></div><div className="h-px flex-1 bg-border/50" />
      </div>)}
    </div>
    <svg data-slot="skeleton" aria-hidden="true" viewBox="0 0 100 100" preserveAspectRatio="none"
      className="absolute top-3 right-3.5 bottom-[58px] left-20 h-[calc(100%-70px)] w-[calc(100%-94px)] animate-pulse overflow-visible fill-none stroke-muted-foreground/30 [&>*]:[stroke-width:2.5] [&>*]:[vector-effect:non-scaling-stroke]">
      <polyline points="0,32 20,20 40,32 60,28 80,20 100,28" />
      <polyline points="0,58 20,64 40,53 60,65 80,58 100,53" strokeDasharray="5 4" />
    </svg>
    <div aria-hidden="true" className="absolute right-2 bottom-[33px] left-[74px] flex justify-between">
      {[0, 1, 2, 3, 4, 5].map(month => <Skeleton key={month} className="h-2.5 w-5" />)}
    </div>
    <div aria-hidden="true" className="absolute inset-x-0 bottom-0.5 flex justify-center gap-4">
      <Skeleton className="h-3 w-16" /><Skeleton className="h-3 w-16" />
    </div>
  </div>;
}

/** Same ring as the compact and portfolio donuts: 90% of the chart box, less the 5px Recharts margin on each side. */
export function DonutSkeleton({ portfolio = false }: { portfolio?: boolean }) {
  return <div role="status" className={cn("mx-auto flex w-full items-center justify-center", portfolio ? "h-56 max-w-60" : "h-44 max-w-48")}>
    <span className="sr-only">Carregando gráfico</span>
    <Skeleton aria-hidden="true" className={cn("flex aspect-square w-[calc(90%-9px)] items-center justify-center rounded-full border-muted bg-transparent", portfolio ? "max-w-[193px] border-[18px]" : "max-w-[149px] border-[17px]")}>
      <Skeleton className="h-4 w-20" />
    </Skeleton>
  </div>;
}

export function ListSkeleton({ rows = 3, rowClassName = "min-h-16", className = "", compact = false }: { rows?: number; rowClassName?: string; className?: string; compact?: boolean }) {
  return <div role="status" className={cn("grid", !compact && "divide-y divide-border", className)}>
    <span className="sr-only">Carregando registros</span>
    {Array.from({ length: rows }, (_, item) => <div key={item} aria-hidden="true" className={cn("flex min-w-0 items-center gap-3 py-2", rowClassName)}>{compact && <Skeleton className="size-2.5 shrink-0 rounded-full" />}<div className="grid min-w-0 flex-1 gap-2"><Skeleton className={compact ? "h-4 w-1/2" : "h-3.5 w-1/2"} />{!compact && <Skeleton className="h-3 w-1/3" />}</div><Skeleton className="h-4 w-20" /></div>)}
  </div>;
}

/** Same rows as CategorySpendingList: name, amount and share bar, largest first. Detailed rows add the line of the report ranking. */
export function CategorySkeleton({ rows = 6, detailed = false }: { rows?: number; detailed?: boolean }) {
  return <div role="status" className={cn("grid", !detailed && "gap-3")}><span className="sr-only">Carregando categorias</span>
    {Array.from({ length: rows }, (_, item) => <div key={item} aria-hidden="true" className={cn("grid gap-1.5", detailed && "py-2")}>
      <div className="flex h-5 items-center justify-between gap-3"><Skeleton className="h-3.5 w-24" /><Skeleton className="h-3 w-28" /></div>
      <div className="h-1.5 overflow-hidden rounded-full bg-muted/50"><Skeleton className="h-full rounded-full" style={{ width: `${Math.max(6, 48 - item * 11)}%` }} /></div>
      {detailed && <div className="flex h-4 items-center justify-between gap-3"><Skeleton className="h-3 w-20" /><Skeleton className="h-3 w-24" /></div>}
    </div>)}
  </div>;
}

type SeriesShape = "result" | "lines" | "stacked" | "total";
/** Share of the plot height above and below zero, one pair per month. */
const seriesBars: Record<Exclude<SeriesShape, "lines">, { zero: number; bars: [up: number, down: number][] }> = {
  result: { zero: 66.7, bars: [[45, 28], [53, 24], [45, 32], [48, 23], [53, 28], [48, 32]] },
  stacked: { zero: 100, bars: [[70, 0], [60, 0], [79, 0], [58, 0], [70, 0], [79, 0]] },
  total: { zero: 100, bars: [[50, 0], [57, 0], [60, 0], [67, 0], [73, 0], [77, 0]] },
};

const seriesLines: Partial<Record<SeriesShape, string[]>> = {
  result: ["8.3,49 25,37 41.7,53 58.3,42 75,41 91.7,50"],
  lines: ["0,100 7,62 14,50 35,46 42,29 100,29", "0,100 7,62 14,50 35,45 82,43 88,20"],
  total: ["8.3,50 25,43 41.7,40 58.3,33 75,27 91.7,23"],
};

/** Mirrors SeriesChart: value axis, grid, bars around zero, lines, ticks and the legend below, which wraps like the real one. */
export function SeriesChartSkeleton({ shape = "result", legend = 3 }: { shape?: SeriesShape; legend?: number }) {
  const { zero, bars } = seriesBars[shape === "lines" ? "stacked" : shape];
  return <div role="status">
    <span className="sr-only">Carregando gráfico</span>
    <div aria-hidden="true" className="relative h-64 lg:h-72">
      <div className="absolute top-2 right-2 bottom-[30px] left-0 flex flex-col justify-between">
        {[0, 1, 2, 3].map(line => <div key={line} className="flex h-0 items-center gap-1.5">
          <div className="flex w-17 shrink-0 justify-end"><Skeleton className={Math.round(zero / 100 * 3) === line ? "h-2.5 w-2" : "h-2.5 w-12"} /></div>
          <div className={cn("h-px flex-1", Math.round(zero / 100 * 3) === line ? "bg-muted-foreground/30" : "bg-border/50")} />
        </div>)}
      </div>
      <div className="absolute top-2 right-2 bottom-[30px] left-[74px] flex">
        {shape !== "lines" && bars.map(([up, down], month) => <div key={month} className="relative flex-1">
          <Skeleton className="absolute left-1/2 w-7 max-w-[70%] -translate-x-1/2 rounded-[3px] rounded-b-none" style={{ bottom: `${100 - zero}%`, height: `${up}%` }} />
          {down > 0 && <Skeleton className="absolute left-1/2 mt-px w-7 max-w-[70%] -translate-x-1/2 rounded-[3px] rounded-t-none" style={{ top: `${zero}%`, height: `${down}%` }} />}
        </div>)}
        {seriesLines[shape] && <svg data-slot="skeleton" viewBox="0 0 100 100" preserveAspectRatio="none"
          className="absolute inset-0 size-full animate-pulse fill-none stroke-muted-foreground/30 [&>*]:[stroke-width:2] [&>*]:[vector-effect:non-scaling-stroke]">
          {seriesLines[shape].map(points => <polyline key={points} points={points} />)}
        </svg>}
      </div>
      <div className={cn("absolute right-2 bottom-[7px] left-[74px] flex", shape === "lines" && "justify-between")}>
        {[0, 1, 2, 3, 4, 5].map(tick => <div key={tick} className={shape === "lines" ? undefined : "flex flex-1 justify-center"}><Skeleton className={shape === "lines" ? "h-2.5 w-3" : "h-2.5 w-5"} /></div>)}
      </div>
    </div>
    {legend > 0 && <div aria-hidden="true" className="mt-3 flex flex-wrap justify-center gap-x-4 gap-y-1">
      {Array.from({ length: legend }, (_, item) => <div key={item} className="flex h-4 items-center"><Skeleton className="h-3 w-18" /></div>)}
    </div>}
  </div>;
}

/** Mirrors MoneyFlowChart: income on the left, the total in the middle and where it went on the right. */
export function MoneyFlowSkeleton() {
  return <div role="status"><span className="sr-only">Carregando gráfico</span>
    <svg data-slot="skeleton" aria-hidden="true" viewBox="0 0 100 100" preserveAspectRatio="none" className="h-85 w-full animate-pulse fill-muted">
      <path className="opacity-40" d="M2,25H49V77H2Z M51,25C74,25 74,10 98,10V27C74,27 74,42 51,42Z M51,43C74,43 74,34 98,34V41C74,41 74,50 51,50Z M51,51C74,51 74,48 98,48V53C74,53 74,56 51,56Z M51,57C74,57 74,65 98,65V85C74,85 74,77 51,77Z" />
      <path d="M0.8,25h1.4v52h-1.4Z M49.3,25h1.4v52h-1.4Z M97.8,10h1.4v17h-1.4Z M97.8,34h1.4v7h-1.4Z M97.8,48h1.4v5h-1.4Z M97.8,65h1.4v20h-1.4Z" />
    </svg>
  </div>;
}

/** Mirrors the monthly detail table: a heading row and one row per category and total. */
export function TableSkeleton({ rows = 11, columns = 7 }: { rows?: number; columns?: number }) {
  return <div role="status"><span className="sr-only">Carregando tabela</span>
    {Array.from({ length: rows }, (_, row) => <div key={row} aria-hidden="true" className="flex h-8 items-center px-2">
      <div className="flex-[2]"><Skeleton className="h-3.5 w-28" /></div>
      {Array.from({ length: columns }, (_, column) => <div key={column} className="flex flex-1 justify-end"><Skeleton className="h-3 w-14" /></div>)}
    </div>)}
  </div>;
}
