import { dashboardPreferencesSchema, defaultDashboardPreferences } from "@finance/contracts";
import { initialPaths, sessionPath } from "@/components/workspace-queries";
import { workspaceRoute } from "@/components/workspace-route-data";
import { financeQuery } from "@/lib/finance-api";
import { readSession, sessionResponse } from "./auth";
import { financeApplication } from "./finance";

/** Answers by path. The page uses them as its first load instead of asking the API again. */
export type InitialLoad = Record<string, unknown>;

/** Null leaves the page to load by itself, as it does without a session or when a read fails. */
export async function readInitialLoad(target: string | null, token: string | undefined): Promise<InitialLoad | null> {
  if (!target || !token) return null;
  try {
    const { pathname, search } = new URL(target, "http://local");
    const route = workspaceRoute(pathname);
    // A link to Transações chooses its own period.
    if (!route || (route.section === "entries" && search)) return null;
    const session = await readSession(token);
    if (!session) return null;
    const preferences = dashboardPreferencesSchema.safeParse(session.dashboardPreferences);
    const paths = initialPaths(route.section, preferences.success ? preferences.data : defaultDashboardPreferences, route.accountId);
    const { service } = financeApplication();
    const answers = await Promise.all(paths.map(async path => {
      const url = new URL(path, "http://local");
      const response = await financeQuery(service, url.pathname.slice("/api/v1/".length), url);
      return response.ok ? [[path, await response.json()] as const] : [];
    }));
    return Object.fromEntries([[sessionPath, { ok: true, data: sessionResponse(session) }], ...answers.flat()]);
  } catch { return null; }
}
