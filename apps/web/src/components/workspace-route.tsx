"use client";

import { usePathname } from "next/navigation";
import { useContext, useEffect, useState, type ReactNode } from "react";
import { Workspace } from "./workspace";
import { WorkspaceClientContext } from "./workspace-client";
import { withInitialLoad } from "./workspace-initial";
import { workspaceRoute } from "./workspace-route-data";

export function WorkspaceRoute({ initial, children }: { initial: Record<string, unknown> | null; children: ReactNode }) {
  const route = workspaceRoute(usePathname());
  const base = useContext(WorkspaceClientContext);
  const [load] = useState(() => withInitialLoad(base, initial));
  // Children ask for their data before this effect. Whatever is left would be stale later.
  useEffect(() => load.discard(), [load]);
  // The shared layout keeps session, SSE and loaded data alive across routes.
  return route ? <WorkspaceClientContext.Provider value={load.client}>
    <Workspace section={route.section} accountId={route.accountId} openNew={route.openNew} />
  </WorkspaceClientContext.Provider> : children;
}
