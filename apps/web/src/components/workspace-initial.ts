import { dashboardPreferencesSchema, defaultDashboardPreferences, dashboardReportResponseSchema, monthlySummaryResponseSchema } from "@finance/contracts";
import { financialReportPeriod, reportPeriod } from "./finance-format";
import type { WorkspaceClient } from "./workspace-client";
import { cycleStartDayFor, reportPath, sessionPath, workspacePath } from "./workspace-queries";
import type { ExpenseForecastOption, References, Section, StatementOption } from "./workspace-types";

// The router may hand over the same payload again after leaving the workspace, when it is no longer current.
const used = new WeakSet<object>();

/** Serves each answer prepared by the server once, then goes back to the network. */
export function withInitialLoad(base: WorkspaceClient, initial: Record<string, unknown> | null) {
  const answers = new Map(initial && !used.has(initial) ? Object.entries(initial) : []);
  const client: WorkspaceClient = {
    ...base,
    initial: path => answers.get(path),
    request(path, options) {
      if ((options?.method ?? "GET") !== "GET" || !answers.has(path)) return base.request(path, options);
      const answer = answers.get(path);
      answers.delete(path);
      return Promise.resolve(Response.json(answer));
    },
  };
  return { client, discard() { if (initial) used.add(initial); answers.clear(); } };
}

export type WorkspaceData = References & { forecasts: ExpenseForecastOption[] };

export function splitWorkspaceData({ forecasts, statements, ...loaded }: WorkspaceData) {
  const isEmpty = (statement: StatementOption) => !statement.openingDebtMinor && statement.items?.length === 0 && statement.paidMinor === "0";
  return { forecasts, references: { ...loaded, statements: statements.filter(statement => !isEmpty(statement)), openingDebtTargets: statements.filter(isEmpty) } satisfies References };
}

/** First state of the screen, so the server already sends it filled in. */
export function initialWorkspaceState({ initial }: WorkspaceClient, section: Section) {
  const session = initial?.(sessionPath) as { data: { authenticated: boolean; csrfToken: string | null; dashboardPreferences: unknown } } | undefined;
  if (!session?.data.authenticated) return null;
  const saved = dashboardPreferencesSchema.safeParse(session.data.dashboardPreferences);
  const preferences = saved.success ? saved.data : defaultDashboardPreferences, cycleStartDay = cycleStartDayFor(section, preferences);
  const month = reportPeriod("month"), period = cycleStartDay === undefined ? month : financialReportPeriod("month", cycleStartDay);
  const workspace = initial?.(workspacePath(section, month)) as { data: WorkspaceData } | undefined;
  const answer = initial?.(reportPath(section, "month", period, cycleStartDay)), range = `${period.from}:${period.to}:${cycleStartDay ?? "calendar"}`;
  const summary = section === "investments" ? monthlySummaryResponseSchema.safeParse(answer) : null, dashboard = summary ? null : dashboardReportResponseSchema.safeParse(answer);
  const reports = dashboard?.success && dashboard.data.ok ? dashboard.data.data : null;
  const report = summary?.success && summary.data.ok ? summary.data.data : reports?.summary;
  return {
    csrf: session.data.csrfToken ?? "", preferences,
    data: workspace ? { ...splitWorkspaceData(workspace.data), scope: `${section}:${month.from}:${month.to}` } : null,
    report: report ? { range, data: report } : null,
    analytics: reports ? { range, categories: reports.categories, series: reports.series } : null,
  };
}
