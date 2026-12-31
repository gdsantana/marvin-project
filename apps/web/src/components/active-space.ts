import type { Space } from "@finance/contracts";
import { SPACE_HEADER } from "@finance/contracts/panel";
import { isUuid } from "./workspace-route-data";

// Per tab in sessionStorage; localStorage only gives new tabs their starting space.
const spaceKey = "marvin.space";
const lostKey = "marvin.space-lost";
const userKey = "marvin.user";

let active: string | null | undefined;
let leaving = false;

/** Storage can be unavailable; the page then keeps the user's own space. */
function attempt<T>(work: () => T): T | null {
  try { return work(); } catch { return null; }
}

/** Choices are stored as "user|space", so another person signing in on this browser does not inherit them. */
function choicePrefix() {
  return `${localStorage.getItem(userKey) ?? ""}|`;
}

function readChoice(storage: Storage) {
  const value = storage.getItem(spaceKey);
  const prefix = choicePrefix();
  return value?.startsWith(prefix) ? value.slice(prefix.length) : null;
}

/** An address with ?space= opens that space in this tab, so a link reaches the data it was written about. */
function linkedSpace() {
  const linked = new URLSearchParams(window.location.search).get("space");
  return linked && isUuid(linked) ? linked : null;
}

export function activeSpace() {
  // The server only prepares pages for the user's own space.
  if (typeof window === "undefined") return null;
  if (active === undefined) {
    const chosen = active = linkedSpace() ?? attempt(() => readChoice(sessionStorage) ?? readChoice(localStorage)) ?? "";
    // Kept from the start, even when it is the user's own space: otherwise a reload would follow what another tab chose.
    attempt(() => sessionStorage.setItem(spaceKey, choicePrefix() + chosen));
  }
  return active || null;
}

/** Loads the page again in the chosen space. Until then this page sends nothing, so no form writes to the wrong space. */
function leaveTo(path: string) {
  leaving = true;
  window.addEventListener("pageshow", event => { if (event.persisted) window.location.reload(); });
  window.location.assign(path);
}

export function switchSpace(spaceId: string | null) {
  attempt(() => {
    const choice = choicePrefix() + (spaceId ?? "");
    sessionStorage.setItem(spaceKey, choice);
    localStorage.setItem(spaceKey, choice);
  });
  leaveTo("/");
}

function loseSpace(spaceId: string) {
  attempt(() => {
    sessionStorage.setItem(lostKey, "1");
    sessionStorage.setItem(spaceKey, choicePrefix());
    // Another tab may have chosen a space that is still valid.
    if (readChoice(localStorage) === spaceId) localStorage.removeItem(spaceKey);
  });
  leaveTo("/");
}

/** Binds later choices to whoever signed in, dropping what this tab had in memory. */
export function rememberUser(username: string) {
  attempt(() => localStorage.setItem(userKey, username.trim().toLowerCase()));
  active = undefined;
}

export function forgetSpace() {
  attempt(() => { sessionStorage.removeItem(spaceKey); localStorage.removeItem(spaceKey); });
  active = undefined;
}

export function spaceEventsUrl() {
  const space = activeSpace();
  return space ? `/api/events?space=${encodeURIComponent(space)}` : "/api/events";
}

/** Sends every request to the active space. Losing access to it returns to the user's own space. */
export async function scopedRequest(path: string, options?: RequestInit): Promise<Response> {
  if (leaving) return new Promise(() => {});
  const space = activeSpace();
  if (!space) return fetch(path, options);
  const headers = new Headers(options?.headers);
  headers.set(SPACE_HEADER, space);
  const response = await fetch(path, { ...options, headers });
  // Space administration answers about the space in its path, not about the active one.
  if (response.status === 403 && !path.startsWith("/api/spaces")) {
    const body = await response.clone().json().catch(() => null);
    if (body?.error?.code === "SPACE_FORBIDDEN" && !leaving) loseSpace(space);
  }
  return response;
}

/** True once after the page returned to the user's own space because access to another one ended. */
export function takeLostSpaceNotice() {
  return attempt(() => {
    const lost = sessionStorage.getItem(lostKey) !== null;
    sessionStorage.removeItem(lostKey);
    return lost;
  }) ?? false;
}

/** Every account starts with a space of the same name, so spaces of other people carry who administers them. */
export function spaceLabel(space: Pick<Space, "name" | "role" | "owner">) {
  return space.role === "owner" ? space.name : `${space.name} · ${space.owner}`;
}
