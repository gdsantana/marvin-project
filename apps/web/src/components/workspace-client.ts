"use client";

import { createContext, useContext } from "react";
import { scopedRequest, spaceEventsUrl } from "./active-space";

export interface WorkspaceClient {
  localDemo?: boolean;
  request(path: string, options?: RequestInit): Promise<Response>;
  /** Answer that came with the page, while nobody has requested it. */
  initial?(path: string): unknown;
  takeInitial?(path: string): boolean;
  /** Called when the data changes, so parts of the screen that start later do not use an old answer. */
  discardInitial?(): void;
  /** `revision` is the version of the data already on the page, when known. */
  subscribe(refresh: () => void, revision?: string): () => void;
  accountHref(id: string): string;
  exit?: () => void;
}

export const WorkspaceClientContext = createContext<WorkspaceClient>({
  request: scopedRequest,
  subscribe(refresh, revision) {
    const source = new EventSource(spaceEventsUrl());
    let connected = false;
    source.addEventListener("finance-changed", refresh);
    source.addEventListener("open", () => {
      // Changes made while disconnected are not sent again.
      if (connected) refresh();
      connected = true;
    });
    // The first connection tells whether something changed since the page read its data.
    source.addEventListener("revision", event => { if ((event as MessageEvent<string>).data !== revision) refresh(); }, { once: true });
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
