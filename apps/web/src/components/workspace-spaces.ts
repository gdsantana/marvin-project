"use client";

import { useCallback, useEffect, useState } from "react";
import type { Space, SpacesOverview } from "@finance/contracts";
import { loadContracts } from "@/lib/contract-schemas";
import { activeSpace } from "./active-space";
import { useWorkspaceClient } from "./workspace-client";
import { spacesPath } from "./workspace-queries";

export const spaceRoleLabels: Record<Space["role"], string> = { owner: "Administração", editor: "Edição", viewer: "Somente leitura" };

/** The spaces the user takes part in. Loading them is not a condition for using the page: the server decides access. */
export function useWorkspaceSpaces(authenticated: boolean | null, reloadToken: number) {
  const { request, localDemo, initial, takeInitial } = useWorkspaceClient();
  const [overview, setOverview] = useState<SpacesOverview | null>(() => (initial?.(spacesPath) as { data: SpacesOverview } | undefined)?.data ?? null);
  const [error, setError] = useState(false);
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    if (!authenticated || localDemo || takeInitial?.(spacesPath)) return;
    const controller = new AbortController();
    request(spacesPath, { cache: "no-store", signal: controller.signal }).then(async response => {
      if (!response.ok) throw new Error("Could not load spaces");
      const [{ spacesOverviewSchema }, body] = await Promise.all([loadContracts(), response.json()]);
      const data = spacesOverviewSchema.parse(body.data);
      if (controller.signal.aborted) return;
      setOverview(data);
      setError(false);
    }).catch(() => { if (!controller.signal.aborted) setError(true); });
    return () => controller.abort();
  }, [authenticated, localDemo, reloadToken, request, revision, takeInitial]);

  const spaces = overview?.spaces ?? [];
  const selected = overview ? activeSpace() : null;
  const current = spaces.find(space => selected ? space.id === selected : space.isDefault) ?? null;
  // Without the list the role here is unknown, unless this is the user's own space.
  const unconfirmed = error && !overview && activeSpace() !== null;
  return {
    overview, spaces, current, unconfirmed, failed: error && !overview,
    readOnly: current?.role === "viewer" || unconfirmed,
    refresh: useCallback(() => setRevision(value => value + 1), []),
  };
}
