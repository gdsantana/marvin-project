import { dashboardPreferencesSchema, defaultDashboardPreferences, type MonthlySummary } from "@finance/contracts";
import { initialPaths, investmentAssetsPath, investmentLotsPath, revisionKey, sessionPath } from "@/components/workspace-queries";
import { workspaceRoute } from "@/components/workspace-route-data";
import { financeQuery } from "@/lib/finance-api";
import { readSession, sessionResponse } from "./auth";
import { financeApplication } from "./finance";
import { financeRevision } from "./finance-events";

/** Answers by path. The page uses them as its first load instead of asking the API again. */
export type InitialLoad = Record<string, unknown>;

/** Null leaves the page to load by itself, as it does without a session or when a read fails or takes too long. */
export async function readInitialLoad(target: string | null, token: string | undefined, timeoutMs = 1_500): Promise<InitialLoad | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<null>(resolve => { timer = setTimeout(resolve, timeoutMs, null); });
  try { return await Promise.race([loadPage(target, token), timeout]); }
  finally { clearTimeout(timer); }
}

async function loadPage(target: string | null, token: string | undefined): Promise<InitialLoad | null> {
  if (!target || !token) return null;
  try {
    const { pathname, search } = new URL(target, "http://local");
    const route = workspaceRoute(pathname);
    if (!route) return null;
    // Taken before the reads, so a change made during them is noticed.
    const revision = financeRevision();
    const session = await readSession(token);
    if (!session) return null;
    const preferences = dashboardPreferencesSchema.safeParse(session.dashboardPreferences);
    // A link to Transações chooses its own period, which the page then asks for.
    const paths = route.section === "entries" && search ? [] : initialPaths(route.section, preferences.success ? preferences.data : defaultDashboardPreferences, route.accountId);
    const { service } = financeApplication();
    const read = async (path: string) => {
      const url = new URL(path, "http://local");
      const response = await financeQuery(service, url.pathname.slice("/api/v1/".length), url);
      return response.ok ? await response.json() as { data: unknown } : null;
    };
    const load = async (list: string[]) => (await Promise.all(list.map(async path => [path, await read(path)] as const))).filter(([, answer]) => answer);
    const answers = await load(paths);
    // The report tells which accounts have lots to show.
    const investments = route.section === "investments" ? (answers.find(([path]) => path === paths[1])?.[1]?.data as MonthlySummary | undefined)?.investments : undefined;
    if (investments?.accounts.length) answers.push(...await load([investmentAssetsPath, ...investments.accounts.map(account => investmentLotsPath(account.accountId))]));
    return Object.fromEntries([[revisionKey, revision], [sessionPath, { ok: true, data: sessionResponse(session) }], ...answers]);
  } catch { return null; }
}
