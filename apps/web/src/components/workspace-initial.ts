import type { DashboardPreferences, DashboardReport, MonthlySummary } from "@finance/contracts";
import { defaultDashboardPreferences } from "@finance/contracts/panel";
import { activeSpace } from "./active-space";
import { financialReportPeriod, reportPeriod } from "./finance-format";
import type { WorkspaceClient } from "./workspace-client";
import { cycleStartDayFor, reportPath, revisionKey, sessionPath, spaceEntryKey, workspacePath } from "./workspace-queries";
import type { ExpenseForecastOption, References, Section, StatementOption } from "./workspace-types";

// The router may hand over the same payload again after leaving the workspace, when it is no longer current.
const used = new WeakSet<object>();

/** This tab may still point to a space the person left or opened by a link. Its requests go there, so these answers would not match. */
function isFromActiveSpace(initial: Record<string, unknown>) {
  const active = typeof window === "undefined" ? null : activeSpace();
  return active === null || initial[spaceEntryKey] === undefined || initial[spaceEntryKey] === active;
}

/**
 * Answers prepared by the server. A component starts with `initial(path)` as its state, and its first load is
 * skipped when `takeInitial(path)` says that the state already holds the answer. Each answer serves once. A component
 * that may mount with another period or account must read it before taking it, because its state started without it.
 */
export function withInitialLoad(base: WorkspaceClient, initial: Record<string, unknown> | null) {
  const answers = new Map(initial && !used.has(initial) && isFromActiveSpace(initial) ? Object.entries(initial) : []);
  const revision = answers.get(revisionKey) as string | undefined, discard = () => answers.clear();
  const client: WorkspaceClient = {
    ...base, initial: path => answers.get(path), takeInitial: path => answers.delete(path), discardInitial: discard,
    subscribe: refresh => base.subscribe(refresh, revision),
  };
  return { client, markUsed() { if (initial) used.add(initial); }, discard };
}

export type WorkspaceData = References & { forecasts: ExpenseForecastOption[] };

export function splitWorkspaceData({ forecasts, statements, ...loaded }: WorkspaceData) {
  const isEmpty = (statement: StatementOption) => !statement.openingDebtMinor && statement.items?.length === 0 && statement.paidMinor === "0";
  return { forecasts, references: { ...loaded, statements: statements.filter(statement => !isEmpty(statement)), openingDebtTargets: statements.filter(isEmpty) } satisfies References };
}

/** First state of the screen, so the server already sends it filled in. */
export function initialWorkspaceState({ initial }: WorkspaceClient, section: Section) {
  const session = initial?.(sessionPath) as { data: { authenticated: boolean; csrfToken: string | null; dashboardPreferences: DashboardPreferences | null } } | undefined;
  if (!session?.data.authenticated) return null;
  const preferences = session.data.dashboardPreferences ?? defaultDashboardPreferences, cycleStartDay = cycleStartDayFor(section, preferences);
  const month = reportPeriod("month"), period = cycleStartDay === undefined ? month : financialReportPeriod("month", cycleStartDay);
  const workspace = initial?.(workspacePath(section, month)) as { data: WorkspaceData } | undefined;
  const answer = initial?.(reportPath(section, "month", period, cycleStartDay)), range = `${period.from}:${period.to}:${cycleStartDay ?? "calendar"}`;
  const loaded = (answer as { data: DashboardReport | MonthlySummary } | undefined)?.data;
  const reports = loaded && "summary" in loaded ? loaded : null, report = loaded && "summary" in loaded ? loaded.summary : loaded;
  return {
    csrf: session.data.csrfToken ?? "", preferences,
    data: workspace ? { ...splitWorkspaceData(workspace.data), scope: `${section}:${month.from}:${month.to}` } : null,
    report: report ? { range, data: report } : null,
    analytics: reports ? { range, categories: reports.categories, series: reports.series } : null,
  };
}
