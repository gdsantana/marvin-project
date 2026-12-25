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

/** Same rows as CategorySpendingList: name, amount and share bar, largest first. */
export function CategorySkeleton({ rows = 6 }: { rows?: number }) {
  return <div role="status" className="grid gap-3"><span className="sr-only">Carregando categorias</span>
    {Array.from({ length: rows }, (_, item) => <div key={item} aria-hidden="true" className="grid gap-1.5">
      <div className="flex h-5 items-center justify-between gap-3"><Skeleton className="h-3.5 w-24" /><Skeleton className="h-3 w-28" /></div>
      <div className="h-1.5 overflow-hidden rounded-full bg-muted/50"><Skeleton className="h-full rounded-full" style={{ width: `${Math.max(6, 48 - item * 11)}%` }} /></div>
    </div>)}
  </div>;
}
