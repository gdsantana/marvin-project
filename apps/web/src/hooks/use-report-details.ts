import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { reportDetailsResponseSchema, type CategoryReport, type DailySpending, type ReportTrend } from "@finance/contracts";
import { recentMonths } from "@/components/finance-chart-data";
import type { ReportRange } from "@/components/finance-format";
import { previousCategoryPeriod, type Period } from "@/components/reports-data";
import { useWorkspaceClient } from "@/components/workspace-client";

export type ReportDetails = {
  trends: ReportTrend[];
  days: DailySpending[];
  previous: { period: Period; categories: CategoryReport[]; days: DailySpending[] } | null;
};

/** Loads the trend window and the previous period, which stays null when nothing was recorded in it. A refresh keeps the last data of the same period on screen. */
export function useReportDetails(range: ReportRange, { from, to }: Period, reloadToken: number) {
  const { request } = useWorkspaceClient();
  const router = useRouter();
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{ scope: string; data: ReportDetails }>();
  const [failed, setFailed] = useState<string>();
  const scope = `${range}:${from}:${to}`;

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const before = previousCategoryPeriod(range, from);
    const load = async () => {
      const query = new URLSearchParams({ from, to, trendsFrom: recentMonths(to, range === "year" ? 12 : 6)[0]!.from, ...(before && { previousFrom: before.from, previousTo: before.to }) });
      const response = await request(`/api/v1/reports/details?${query}`, { cache: "no-store", signal });
      if (response.status === 401 && !signal.aborted) router.replace("/login");
      if (!response.ok) throw new Error("reports/details");
      const parsed = reportDetailsResponseSchema.parse(await response.json());
      if (!parsed.ok) throw new Error("reports/details");
      const { trends, days, previous } = parsed.data;
      if (!signal.aborted) setResult({ scope, data: { trends, days, previous: before && previous?.categories.length ? { period: before, ...previous } : null } });
    };
    setFailed(undefined);
    load().catch(() => { if (!signal.aborted) setFailed(scope); });
    return () => controller.abort();
  }, [request, router, range, from, to, scope, reloadToken, attempt]);

  return {
    details: result?.scope === scope ? result.data : null,
    failed: failed === scope,
    retry: useCallback(() => setAttempt(value => value + 1), []),
  };
}
