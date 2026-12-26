import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import type { CategoryReport, DailySpending, ReportDetailsResponse, ReportTrend } from "@finance/contracts";
import { readAnswer } from "@/lib/contract-schemas";
import type { ReportRange } from "@/components/finance-format";
import { previousCategoryPeriod, type Period } from "@/components/reports-data";
import { useWorkspaceClient } from "@/components/workspace-client";
import { reportDetailsPath } from "@/components/workspace-queries";

export type ReportDetails = {
  trends: ReportTrend[];
  days: DailySpending[];
  previous: { period: Period; categories: CategoryReport[]; days: DailySpending[] } | null;
};

function readDetails(parsed: ReportDetailsResponse, before: Period | null): ReportDetails {
  if (!parsed.ok) throw new Error("reports/details");
  const { trends, days, previous } = parsed.data;
  return { trends, days, previous: before && previous?.categories.length ? { period: before, ...previous } : null };
}

/** Loads the trend window and the previous period, which stays null when nothing was recorded in it. A refresh keeps the last data of the same period on screen. */
export function useReportDetails(range: ReportRange, { from, to }: Period, reloadToken: number) {
  const { request, initial, takeInitial } = useWorkspaceClient();
  const router = useRouter();
  const [attempt, setAttempt] = useState(0);
  const scope = `${range}:${from}:${to}`;
  const [result, setResult] = useState<{ scope: string; data: ReportDetails } | undefined>(() => {
    const body = initial?.(reportDetailsPath(range, { from, to })) as ReportDetailsResponse | undefined;
    return body ? { scope, data: readDetails(body, previousCategoryPeriod(range, from)) } : undefined;
  });
  const [failed, setFailed] = useState<string>();

  useEffect(() => {
    const path = reportDetailsPath(range, { from, to });
    const before = previousCategoryPeriod(range, from);
    const ready = initial?.(path) as ReportDetailsResponse | undefined;
    if (takeInitial?.(path)) {
      if (ready) setResult(current => current?.scope === scope ? current : { scope, data: readDetails(ready, before) });
      setFailed(undefined);
      return;
    }
    const controller = new AbortController();
    const { signal } = controller;
    const load = async () => {
      const response = await request(path, { cache: "no-store", signal });
      if (response.status === 401 && !signal.aborted) router.replace("/login");
      if (!response.ok) throw new Error("reports/details");
      const data = readDetails(await readAnswer(response, contracts => contracts.reportDetailsResponseSchema), before);
      if (!signal.aborted) setResult({ scope, data });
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
