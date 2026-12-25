"use client";

import { createContext, useContext } from "react";

export interface WorkspaceClient {
  localDemo?: boolean;
  request(path: string, options?: RequestInit): Promise<Response>;
  /** Answer that came with the page, while nobody has requested it. */
  initial?(path: string): unknown;
  takeInitial?(path: string): boolean;
  subscribe(refresh: () => void): () => void;
  accountHref(id: string): string;
  exit?: () => void;
}

export const WorkspaceClientContext = createContext<WorkspaceClient>({
  request: (path, options) => fetch(path, options),
  subscribe(refresh) {
    const source = new EventSource("/api/events"), startedAt = Date.now();
    let connected = false;
    source.addEventListener("finance-changed", refresh);
    source.addEventListener("open", () => {
      // The first connection starts along with the first load. Later or slow ones may have missed a change,
      // and so may a page that took long to arrive with its data.
      if (connected || Date.now() - startedAt > 2_000 || performance.now() > 2_000) refresh();
      connected = true;
    });
    return () => source.close();
  },
  accountHref: id => `/accounts/${id}`,
});

export function useWorkspaceClient() {
  return useContext(WorkspaceClientContext);
}

export function useWorkspaceMutation(csrf: string | undefined) {
  const { request, localDemo } = useWorkspaceClient();
  return { request, canWrite: csrf !== undefined && (!!csrf || localDemo === true) };
}
