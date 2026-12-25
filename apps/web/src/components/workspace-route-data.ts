import type { Section } from "./workspace-types";

export const isUuid = (value: string) => /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value);

/** Request header with the page address, set by the middleware. */
export const initialTargetHeader = "x-marvin-page";
export const sections = new Set(["settings", "accounts", "investments", "cards", "entries", "statements", "reports"]);

export function workspaceRoute(pathname: string): { section: Section; accountId?: string; openNew?: boolean } | null {
  if (pathname === "/") return { section: "overview" };
  const parts = pathname.replace(/\/$/, "").split("/").slice(1);
  if (parts.length === 1 && parts[0] === "new") return { section: "entries", openNew: true };
  if (parts.length === 1 && sections.has(parts[0]!)) return { section: parts[0] as Section };
  if (parts.length === 2 && parts[0] === "accounts" && isUuid(parts[1]!)) return { section: "accounts", accountId: parts[1] };
  return null;
}
