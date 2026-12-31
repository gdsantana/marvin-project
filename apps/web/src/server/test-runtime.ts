import type { FinanceScope, SpaceAccess } from "@finance/db";
import type { FinanceApplication, FinanceRuntime } from "./finance";

export const testAccess: SpaceAccess = { userId: "c1a6b0c4-3a52-4b0e-9a7a-0f5b8f7c1d01", spaceId: "c1a6b0c4-3a52-4b0e-9a7a-0f5b8f7c1d02", role: "owner" };

export type TestApplication = { [Part in keyof FinanceApplication]?: unknown };

/** Test-only: a person with a single space, whose finances are the given application. */
export function testRuntime(application: TestApplication | ((scope: FinanceScope) => TestApplication), spaces: Partial<FinanceRuntime["spaces"]> = {}): FinanceRuntime {
  const access = async (userId: string, spaceId = testAccess.spaceId) => spaceId === testAccess.spaceId ? { ...testAccess, userId } : null;
  const overview = async () => ({ spaces: [{ id: testAccess.spaceId, name: "Finanças", role: testAccess.role, isDefault: true, memberCount: 1, owner: "owner" }], invitations: [] });
  return {
    spaces: { serviceAccess: async () => testAccess, writers: async () => [testAccess], access, overview, ...spaces } as FinanceRuntime["spaces"],
    forSpace: scope => (typeof application === "function" ? application(scope) : application) as FinanceApplication,
  };
}

/** Test-only: replaces PostgreSQL behind the routes. Returns the function that restores it. */
export function useTestRuntime(application: Parameters<typeof testRuntime>[0], spaces?: Partial<FinanceRuntime["spaces"]>) {
  const runtime = globalThis as typeof globalThis & { marvinFinanceRuntime?: FinanceRuntime };
  const previous = runtime.marvinFinanceRuntime;
  runtime.marvinFinanceRuntime = testRuntime(application, spaces);
  return () => { runtime.marvinFinanceRuntime = previous; };
}
