"use client";

import { createContext, useContext } from "react";

export interface WorkspaceClient {
  localDemo?: boolean;
  request(path: string, options?: RequestInit): Promise<Response>;
  subscribe(refresh: () => void): () => void;
  accountHref(id: string): string;
  exit?: () => void;
}

export const WorkspaceClientContext = createContext<WorkspaceClient>({
  request: (path, options) => fetch(path, options),
  subscribe(refresh) {
    const source = new EventSource("/api/events");
    source.addEventListener("finance-changed", refresh);
    source.addEventListener("open", refresh);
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
