import { chartOpacityTransition, chartTextOpacity, useChartHighlight } from "./chart-highlight";
import { AnimatedPercentage } from "./animated-percentage";
import { chartCoordinate } from "./finance-chart-data";
import { formatCurrencyMinor } from "./finance-format";
import { descending } from "./reports-data";

type SpendingRow = { categoryId: string | null; categoryName: string | null; expenseMinor: string };

/** Largest expenses first, with net refunds last, as in the reports. Income-only categories come from the API with zero expense. */
export function rankedSpending(rows: SpendingRow[]) {
  return rows.filter(row => BigInt(row.expenseMinor) !== 0n).sort((a, b) =>
    descending(BigInt(a.expenseMinor), BigInt(b.expenseMinor)) || (a.categoryName ?? "Sem categoria").localeCompare(b.categoryName ?? "Sem categoria", "pt-BR"));
}

export function CategorySpendingList({ rows: source, currency, limit }: {
  rows: SpendingRow[];
  currency: string;
  limit?: number;
}) {
  const { isDimmed, setActive } = useChartHighlight();
  const ranked = rankedSpending(source);
  const rows = limit === undefined || ranked.length <= limit + 1 ? ranked : ranked.slice(0, limit);
  const rest = ranked.slice(rows.length);
  const total = ranked.reduce((sum, row) => sum + BigInt(row.expenseMinor), 0n);
  if (!rows.length) return <p className="text-sm text-muted-foreground">Sem despesas por categoria neste período.</p>;

  return <>
    <ul className="grid gap-3">{rows.map((item, index) => {
      const amount = BigInt(item.expenseMinor);
      const share = total > 0n ? chartCoordinate(amount, total) : null;
      return <li key={item.categoryId ?? item.categoryName ?? "sem-categoria"} className="grid gap-1.5"
        onPointerEnter={event => { if (event.pointerType !== "touch") setActive(index); }}
        onPointerLeave={() => setActive(null)}>
        <div className={`flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 text-sm ${chartTextOpacity(isDimmed(index))}`}>
          <span className="min-w-0 [overflow-wrap:anywhere]">{item.categoryName ?? "Sem categoria"}</span>
          <span className="min-w-0 text-xs tabular-nums [overflow-wrap:anywhere]">{formatCurrencyMinor(item.expenseMinor, currency)} <span className="text-muted-foreground">{share === null ? "—" : <AnimatedPercentage value={share} />}</span></span>
        </div>
        <div className={`h-1.5 overflow-hidden rounded-full bg-muted ${chartOpacityTransition} ${isDimmed(index) ? "opacity-30" : "opacity-100"}`} aria-hidden="true"><div className="share-bar h-full w-full rounded-full bg-chart-1" style={{ transform: `scaleX(${Math.max(0, Math.min(100, share ?? 0)) / 100})` }} /></div>
      </li>;
    })}</ul>
    {rest.length > 0 && <p className="mt-3 flex flex-wrap justify-between gap-x-3 border-t pt-3 text-sm text-muted-foreground">
      <span>Outras {rest.length} categorias</span>
      <span className="text-xs tabular-nums">{formatCurrencyMinor(rest.reduce((sum, row) => sum + BigInt(row.expenseMinor), 0n).toString(), currency)}</span>
    </p>}
    {ranked.some(item => BigInt(item.expenseMinor) < 0n) && <p className="mt-3 text-xs text-muted-foreground">Valores negativos indicam mais reembolsos do que gastos e não aparecem nas barras.</p>}
  </>;
}
