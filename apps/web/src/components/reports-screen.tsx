import type { ComponentProps } from "react";
import { ExpenseDonutChart } from "./finance-charts";
import { ReportsDashboard } from "./reports-dashboard";
import { SpendingBreakdown } from "./spending-breakdown";

/** Relatórios with everything it draws, so the screen arrives in a single block. */
export function ReportsScreen({ spending, ...props }: Omit<ComponentProps<typeof ReportsDashboard>, "spending"> & { spending: Omit<ComponentProps<typeof SpendingBreakdown>, "donut"> }) {
  return <ReportsDashboard {...props} spending={<SpendingBreakdown {...spending} donut={ExpenseDonutChart} />} />;
}
