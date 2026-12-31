import { cookies, headers } from "next/headers";
import { WorkspaceRoute } from "@/components/workspace-route";
import { initialTargetHeader } from "@/components/workspace-route-data";
import { SESSION_COOKIE } from "@/server/auth";
import { readInitialLoad } from "@/server/initial-load";

export default async function WorkspaceLayout({ children }: { children: React.ReactNode }) {
  const initial = await readInitialLoad((await headers()).get(initialTargetHeader), (await cookies()).get(SESSION_COOKIE)?.value);
  return <WorkspaceRoute initial={initial}>{children}</WorkspaceRoute>;
}
