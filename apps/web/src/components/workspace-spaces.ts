"use client";

import { useCallback, useEffect, useState } from "react";
import { spacesOverviewSchema, type Space, type SpacesOverview } from "@finance/contracts";
import { activeSpace } from "./active-space";
import { useWorkspaceClient } from "./workspace-client";

export const spaceRoleLabels: Record<Space["role"], string> = { owner: "Administração", editor: "Edição", viewer: "Somente leitura" };

/** The spaces the user takes part in. Loading them is not a condition for using the page: the server decides access. */
export function useWorkspaceSpaces(authenticated: boolean | null, reloadToken: number) {
  const { request, localDemo } = useWorkspaceClient();
  const [overview, setOverview] = useState<SpacesOverview | null>(null);
  const [error, setError] = useState(false);
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    if (!authenticated || localDemo) return;
    const controller = new AbortController();
    request("/api/spaces", { cache: "no-store", signal: controller.signal }).then(async response => {
      if (!response.ok) throw new Error("Could not load spaces");
      const data = spacesOverviewSchema.parse((await response.json()).data);
      if (controller.signal.aborted) return;
      setOverview(data);
      setError(false);
    }).catch(() => { if (!controller.signal.aborted) setError(true); });
    return () => controller.abort();
  }, [authenticated, localDemo, reloadToken, request, revision]);

  const spaces = overview?.spaces ?? [];
  const selected = overview ? activeSpace() : null;
  const current = spaces.find(space => selected ? space.id === selected : space.isDefault) ?? null;
  return {
    overview, spaces, current, error,
    readOnly: current?.role === "viewer",
    refresh: useCallback(() => setRevision(value => value + 1), []),
  };
}
