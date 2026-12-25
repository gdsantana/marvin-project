"use client";

import { createContext, useContext } from "react";
import { scopedRequest, spaceEventsUrl } from "./active-space";

export interface WorkspaceClient {
  localDemo?: boolean;
  request(path: string, options?: RequestInit): Promise<Response>;
  subscribe(refresh: () => void): () => void;
  accountHref(id: string): string;
  exit?: () => void;
}

export const WorkspaceClientContext = createContext<WorkspaceClient>({
  request: scopedRequest,
  subscribe(refresh) {
    const source = new EventSource(spaceEventsUrl());
    source.addEventListener("finance-changed", refresh);
    source.addEventListener("open", refresh);
    // A refused connection is final: reloading the data finds out whether the session or the participation ended.
    source.addEventListener("error", () => { if (source.readyState === EventSource.CLOSED) refresh(); });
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
