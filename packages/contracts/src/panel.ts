import type { DashboardPreferences } from "./index.ts";

/** Values the panel needs to open. Kept apart from the schemas, which cost about 20 ms to build in the browser. */
export { financialCycleAt } from "./financial-cycle.ts";
export const defaultDashboardPreferences: DashboardPreferences = { cycleStartDay: 1, periodMode: "calendar" };
/** Header that names the financial space of a Web request. Absent means the user's own space. */
export const SPACE_HEADER = "x-finance-space";
export const recentTransactionCount = 8;
export const investmentCategories = ["fixed_income", "stocks", "real_estate_funds", "crypto"] as const;
