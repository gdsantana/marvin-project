import assert from "node:assert/strict";
import type { TestContext } from "node:test";
import { workAsyncStorage } from "next/dist/server/app-render/work-async-storage.external";
import { workUnitAsyncStorage } from "next/dist/server/app-render/work-unit-async-storage.external";
import { RequestCookiesAdapter } from "next/dist/server/web/spec-extension/adapters/request-cookies";
import { RequestCookies } from "next/dist/server/web/spec-extension/cookies";
import { FinanceService } from "@finance/domain";
import { MemoryRepository } from "@finance/domain/memory";
import { GET, POST } from "../app/api/v1/[...path]/route";
import { CSRF_COOKIE, SESSION_COOKIE } from "./auth";
import type { FinanceRuntime } from "./finance";
import { testAccess, testRuntime, type TestApplication } from "./test-runtime";

export const origin = "https://marvin.test";
export const apiToken = "test-api-token-with-at-least-32-bytes-long";
export const sessionToken = "a".repeat(43);
export const session = {
  userId: testAccess.userId, username: "owner", csrfToken: "csrf", expiresAt: new Date("2999-01-01"),
  dashboardPreferences: { cycleStartDay: 11, periodMode: "financial" as const },
};

const restores = new WeakMap<TestContext, Array<() => void>>();

/** Sets globals or environment variables and puts the first values back when the test ends. */
export function setForTest(t: TestContext, target: object, values: Record<string, unknown>) {
  const record = target as Record<string, unknown>;
  let pending = restores.get(t);
  if (!pending) {
    restores.set(t, pending = []);
    t.after(() => { for (const restore of restores.get(t)!.reverse()) restore(); });
  }
  for (const [key, value] of Object.entries(values)) {
    const known = Object.hasOwn(record, key), previous = record[key];
    pending.push(() => { if (known) record[key] = previous; else delete record[key]; });
    if (value === undefined) delete record[key]; else record[key] = value;
  }
}

type Client = "web" | "mcp" | "anonymous";
export type Send = { as?: Client; method?: string; body?: unknown; key?: string; headers?: Record<string, string>; cookies?: Record<string, string>; signal?: AbortSignal };

/** The test script loads Next's environment first, because next/headers needs it. Calls a route handler as Next does, with the cookies of a signed-in owner or the MCP credential. */
export async function send<R extends Request>(handler: (request: R, context: never) => Promise<Response>, path: string, { as = "web", method = "GET", body, key, headers, cookies, signal = AbortSignal.timeout(10_000) }: Send = {}, params?: object) {
  const url = new URL(path, origin);
  const request = new Request(url, {
    method, signal, ...(body !== undefined && { body: typeof body === "string" ? body : JSON.stringify(body) }),
    headers: { ...(as === "mcp" ? { authorization: `Bearer ${apiToken}` } : as === "web" ? { origin, "x-csrf-token": session.csrfToken } : {}), ...(key && { "idempotency-key": key }), ...headers },
  });
  const jar = new RequestCookies(new Headers(Object.entries(cookies ?? (as === "web" ? { [SESSION_COOKIE]: sessionToken, [CSRF_COOKIE]: session.csrfToken } : {}))
    .map(([name, value]): [string, string] => ["cookie", `${name}=${value}`])));
  const response = await workAsyncStorage.run({ route: url.pathname } as never, () => workUnitAsyncStorage.run(
    { type: "request", phase: "render", cookies: RequestCookiesAdapter.seal(jar) } as never, () => handler(request as R, { params: Promise.resolve(params ?? {}) } as never)));
  const text = response.headers.get("content-type")?.includes("application/json") ? await response.text() : "";
  if (text) assert.equal(JSON.parse(text).ok, response.ok, `${path}: the envelope must agree with the status ${response.status}`);
  return { status: response.status, headers: response.headers, text, body: text ? JSON.parse(text) : null, response };
}

/** The finance API over the real rules, kept in memory. Pass `service` to replace it. */
export function openApi(t: TestContext, { auth, spaces, ...application }: TestApplication & { auth?: Record<string, unknown>; spaces?: Partial<FinanceRuntime["spaces"]> } = {}) {
  const repository = new MemoryRepository(), service = new FinanceService(repository);
  setForTest(t, globalThis, {
    marvinFinanceRuntime: testRuntime({ service, ...application }, spaces),
    marvinAuth: { readSession: async (token: string) => token === sessionToken ? session : null, readDashboardPreferences: async () => session.dashboardPreferences, ...auth },
  });
  setForTest(t, process.env, { MCP_API_TOKEN: apiToken, APP_ORIGIN: origin });
  const params = (path: string) => ({ path: path.split("?")[0]!.split("/") });
  return {
    repository, service,
    get: (path: string, options?: Send) => send(GET, `/api/v1/${path}`, options, params(path)),
    post: (path: string, body: unknown, options?: Send) => send(POST, `/api/v1/${path}`, { method: "POST", body, key: `api-${crypto.randomUUID()}`, ...options }, params(path)),
  };
}
