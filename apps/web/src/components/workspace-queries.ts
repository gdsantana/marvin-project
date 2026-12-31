import type { DashboardPreferences } from "@finance/contracts";
import { financialCycleAt, recentTransactionCount } from "@finance/contracts/panel";
import { recentMonths } from "./finance-chart-data";
import { financialReportPeriod, reportPeriod, todayCivil, type ReportRange } from "./finance-format";
import { previousCategoryPeriod, type Period } from "./reports-data";
import type { Section } from "./workspace-types";

// The server prepares the first load with these same paths, so both sides must build them here.
export const sessionPath = "/api/auth/session";
export const spacesPath = "/api/spaces";
/** Entry of the first load that tells which version of the data it holds. */
export const revisionKey = "revision";
/** Entry of the first load that tells which space it was read from. */
export const spaceEntryKey = "space";

export function workspacePath(section: Section, { from, to }: Period) {
  return `/api/v1/workspace?${new URLSearchParams({
    from, to, statementsTo: section === "statements" ? to : `${Number(todayCivil().slice(0, 4)) + 2}-12-31`,
    ...(section === "entries" && { includeTransactions: "true" }),
    ...(section === "overview" && { latestTransactions: String(recentTransactionCount) }),
  })}`;
}

export function reportPath(section: Section, range: ReportRange, { from, to }: Period, cycleStartDay?: number) {
  const query = new URLSearchParams({ from, to });
  if (section === "investments") return `/api/v1/reports/summary?${query}`;
  const firstMonth = recentMonths(to, range === "year" ? 12 : 6)[0]!.from;
  query.set("seriesFrom", cycleStartDay === undefined ? firstMonth : financialCycleAt(firstMonth, cycleStartDay).from);
  if (cycleStartDay !== undefined) query.set("cycleStartDay", String(cycleStartDay));
  return `/api/v1/reports/dashboard?${query}`;
}

export function reportDetailsPath(range: ReportRange, { from, to }: Period) {
  const before = previousCategoryPeriod(range, from);
  return `/api/v1/reports/details?${new URLSearchParams({ from, to, trendsFrom: recentMonths(to, range === "year" ? 12 : 6)[0]!.from, ...(before && { previousFrom: before.from, previousTo: before.to }) })}`;
}

export function spendingPath({ from, to }: Period, accountId?: string) {
  return `/api/v1/reports/spending?${new URLSearchParams({ from, to, ...(accountId ? { accountId } : {}) })}`;
}

export const investmentAssetsPath = "/api/v1/investments/assets";
export const investmentLotsPath = (accountId: string) => `/api/v1/investments/lots?accountId=${encodeURIComponent(accountId)}`;

export function cycleStartDayFor(section: Section, { periodMode, cycleStartDay }: DashboardPreferences) {
  return section === "overview" && periodMode === "financial" ? cycleStartDay : undefined;
}

/** What a screen asks for when it opens with its default period. */
export function initialPaths(section: Section, preferences: DashboardPreferences, accountId?: string) {
  const month = reportPeriod("month"), cycleStartDay = cycleStartDayFor(section, preferences);
  const paths = [workspacePath(section, month)];
  if (section === "overview" || section === "reports" || section === "investments") {
    paths.push(reportPath(section, "month", cycleStartDay === undefined ? month : financialReportPeriod("month", cycleStartDay), cycleStartDay));
  }
  if (section === "reports") paths.push(reportDetailsPath("month", month));
  if (section === "reports" || accountId) paths.push(spendingPath(month, accountId));
  return paths;
}
