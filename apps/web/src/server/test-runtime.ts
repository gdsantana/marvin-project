import type { SpaceAccess } from "@finance/db";
import type { FinanceApplication, FinanceRuntime } from "./finance";

export const testAccess: SpaceAccess = { userId: "c1a6b0c4-3a52-4b0e-9a7a-0f5b8f7c1d01", spaceId: "c1a6b0c4-3a52-4b0e-9a7a-0f5b8f7c1d02", role: "owner" };

/** Test-only: replaces PostgreSQL behind the routes. Returns the function that restores it. */
export function useTestRuntime(application: { service: unknown; pluggyManualGuard?: FinanceApplication["pluggyManualGuard"] }, spaces: Partial<FinanceRuntime["spaces"]> = {}) {
  const runtime = globalThis as typeof globalThis & { marvinFinanceRuntime?: FinanceRuntime };
  const previous = runtime.marvinFinanceRuntime;
  runtime.marvinFinanceRuntime = {
    spaces: { serviceAccess: async () => testAccess, ...spaces } as FinanceRuntime["spaces"],
    forSpace: () => application as FinanceApplication,
  };
  return () => { runtime.marvinFinanceRuntime = previous; };
}
