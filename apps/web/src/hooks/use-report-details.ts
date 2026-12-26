import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { categoryReportResponseSchema, dailySpendingResponseSchema, reportTrendsResponseSchema, type CategoryReport, type DailySpending, type ReportTrend } from "@finance/contracts";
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
    const load = async (path: string, period: Period) => {
      const response = await request(`/api/v1/reports/${path}?${new URLSearchParams(period)}`, { cache: "no-store", signal });
      if (response.status === 401 && !signal.aborted) router.replace("/login");
      if (!response.ok) throw new Error(path);
      return response.json() as Promise<unknown>;
    };
    const data = <T,>(result: { ok: true; data: T } | { ok: false }) => {
      if (!result.ok) throw new Error();
      return result.data;
    };
    const days = async (period: Period) => data(dailySpendingResponseSchema.parse(await load("daily-spending", period)));
    const period = { from, to }, before = previousCategoryPeriod(range, from);
    setFailed(undefined);
    Promise.all([
      load("trends", { from: recentMonths(to, range === "year" ? 12 : 6)[0]!.from, to }).then(json => data(reportTrendsResponseSchema.parse(json))),
      days(period),
      before && Promise.all([load("categories", before).then(json => data(categoryReportResponseSchema.parse(json))), days(before)]),
    ]).then(([trends, days, previous]) => {
      if (!signal.aborted) setResult({ scope, data: { trends, days, previous: before && previous?.[0].length ? { period: before, categories: previous[0], days: previous[1] } : null } });
    }).catch(() => { if (!signal.aborted) setFailed(scope); });
    return () => controller.abort();
  }, [request, router, range, from, to, scope, reloadToken, attempt]);

  return {
    details: result?.scope === scope ? result.data : null,
    failed: failed === scope,
    retry: useCallback(() => setAttempt(value => value + 1), []),
  };
}
