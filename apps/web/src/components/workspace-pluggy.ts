"use client";

import { useCallback, useEffect, useState } from "react";
import type {
  pluggyAccountLinksSchema, pluggyConnectionInputSchema, pluggySettingsPatchSchema, PluggyConnection, PluggySettings, PluggySnapshot,
} from "@finance/contracts";
import type { z } from "zod";
import { loadContracts } from "@/lib/contract-schemas";
import { scopedRequest } from "./active-space";

const api = "/api/integrations/pluggy";
type DashboardSource = "marvin" | "pluggy";
type Value<T> = { data: T | null; loading: boolean; error: boolean };

async function request(path: string, init?: RequestInit) {
  const response = await scopedRequest(api + path, { ...init, cache: "no-store" });
  if (!response.ok) throw new Error("Pluggy indisponível");
  return (await response.json() as { data: unknown }).data;
}

export function useWorkspacePluggy({
  authenticated, overview, settingsPage, from, to, csrf,
}: {
  authenticated: boolean | null;
  overview: boolean;
  settingsPage: boolean;
  from: string;
  to: string;
  csrf: string;
}) {
  const [source, setSource] = useState<DashboardSource>("marvin");
  const [settings, setSettings] = useState<Value<PluggySettings>>({ data: null, loading: true, error: false });
  const [connections, setConnections] = useState<Value<PluggyConnection[]>>({ data: null, loading: true, error: false });
  const [snapshot, setSnapshot] = useState<Value<PluggySnapshot>>({ data: null, loading: true, error: false });
  const [configurationRevision, setConfigurationRevision] = useState(0);
  const [snapshotRevision, setSnapshotRevision] = useState(0);

  useEffect(() => {
    if (!authenticated || (!settingsPage && !overview)) return;
    const controller = new AbortController();
    const { signal } = controller;
    setSettings(previous => ({ ...previous, loading: true, error: false }));
    void request("/settings", { signal }).then(async payload => {
      const data = (await loadContracts()).pluggySettingsSchema.parse(payload);
      if (signal.aborted) return;
      setSettings({ data, loading: false, error: false });
      if (!data.configured) setSource("marvin");
    }).catch(() => {
      if (!signal.aborted) setSettings(previous => ({ ...previous, loading: false, error: true }));
    });
    return () => controller.abort();
  }, [authenticated, configurationRevision, settingsPage, overview]);

  const configured = settings.data?.configured === true;
  useEffect(() => {
    if (!authenticated || !settingsPage || !configured) return;
    const controller = new AbortController();
    const { signal } = controller;
    setConnections({ data: null, loading: true, error: false });
    void request("/connections", { signal }).then(async payload => {
      const data = (await loadContracts()).pluggyConnectionSchema.array().parse(payload);
      if (!signal.aborted) setConnections({ data, loading: false, error: false });
    }).catch(() => {
      if (!signal.aborted) setConnections({ data: null, loading: false, error: true });
    });
    return () => controller.abort();
  }, [authenticated, configured, configurationRevision, settingsPage]);

  const showingPluggy = overview && source === "pluggy" && configured;
  useEffect(() => {
    if (!authenticated || !showingPluggy) return;
    const controller = new AbortController();
    const { signal } = controller;
    setSnapshot({ data: null, loading: true, error: false });
    const query = new URLSearchParams({ from, to });
    void request(`/dashboard?${query}`, { signal }).then(async payload => {
      const data = (await loadContracts()).pluggySnapshotSchema.parse(payload);
      if (!signal.aborted) setSnapshot({ data, loading: false, error: false });
    }).catch(() => {
      if (!signal.aborted) setSnapshot({ data: null, loading: false, error: true });
    });
    return () => controller.abort();
  }, [authenticated, showingPluggy, from, to, configurationRevision, snapshotRevision]);

  const refreshSettings = useCallback(() => setConfigurationRevision(value => value + 1), []);
  const refreshSnapshot = useCallback(() => setSnapshotRevision(value => value + 1), []);
  const write = (path: string, method: "PATCH" | "POST" | "PUT" | "DELETE", body: unknown) => request(path, {
    method, headers: { "Content-Type": "application/json", "X-CSRF-Token": csrf }, body: JSON.stringify(body),
  });

  return {
    configured, showingPluggy, source, setSource,
    settings: settings.data,
    connections: configured ? (connections.data ?? []) : [],
    settingsLoading: settings.loading || (configured && connections.loading),
    settingsError: settings.error,
    connectionsError: configured && connections.error,
    refreshSettings, configurationRevision,
    snapshot: snapshot.data,
    snapshotLoading: snapshot.loading,
    snapshotError: snapshot.error,
    refreshSnapshot,
    async saveSettings(input: z.input<typeof pluggySettingsPatchSchema>) {
      await write("/settings", "PATCH", (await loadContracts()).pluggySettingsPatchSchema.parse(input));
      setSnapshot({ data: null, loading: true, error: false });
      refreshSettings();
    },
    async addConnection(input: z.input<typeof pluggyConnectionInputSchema>) {
      await write("/connections", "POST", (await loadContracts()).pluggyConnectionInputSchema.parse(input));
      setSnapshot({ data: null, loading: true, error: false });
      refreshSettings();
    },
    async replaceConnection(connectionId: string, itemId: string) {
      await write("/connections", "PUT", (await loadContracts()).pluggyConnectionReplaceSchema.parse({ connectionId, itemId }));
      setSnapshot({ data: null, loading: true, error: false });
      refreshSettings();
    },
    async removeConnection(connectionId: string) {
      await write("/connections", "DELETE", { connectionId });
      setSnapshot({ data: null, loading: true, error: false });
      refreshSettings();
    },
    async saveLinks(links: z.input<typeof pluggyAccountLinksSchema>) {
      await write("/connections", "PATCH", (await loadContracts()).pluggyAccountLinksSchema.parse(links));
      refreshSettings();
    },
    async run() {
      const summary = (await loadContracts()).pluggySyncSummarySchema.parse(await write("/sync", "POST", { requestId: crypto.randomUUID() }));
      refreshSettings();
      return summary;
    },
  };
}
