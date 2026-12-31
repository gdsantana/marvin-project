import assert from "node:assert/strict";
import { test } from "node:test";
import type { FinanceScope, SpaceAccess } from "@finance/db";
import { spaceForbidden } from "@finance/domain";
import { GET, POST } from "../app/api/v1/[...path]/route";
import { GET as readSpaces } from "../app/api/spaces/route";
import { requestedSpace } from "./http";
import { openApi, setForTest } from "./test-api";
import { testAccess, testRuntime, useTestRuntime } from "./test-runtime";

const token = "space-access-test-token-with-32-bytes-or-more";
const other = "c1a6b0c4-3a52-4b0e-9a7a-0f5b8f7c1dff";
const context = { params: Promise.resolve({ path: ["accounts"] }) };
const request = (init: RequestInit = {}) => new Request("http://localhost/api/v1/accounts", { ...init, headers: { authorization: `Bearer ${token}`, ...init.headers } });

async function withService(role: SpaceAccess["role"], configured: string | undefined, run: (scopes: FinanceScope[]) => Promise<void>) {
  const previous = { token: process.env.MCP_API_TOKEN, space: process.env.SERVICE_SPACE_ID };
  const scopes: FinanceScope[] = [];
  const restore = useTestRuntime(scope => {
    scopes.push(scope);
    // The real repository checks the participation when the transaction starts.
    return { service: { listAccounts: async () => { if (scope.spaceId === other) throw spaceForbidden(); return []; }, transactionHistory: async () => [] } };
  }, {
    serviceAccess: async spaceId => spaceId === other ? null : { ...testAccess, role },
    access: async (userId, spaceId) => spaceId === other ? null : { ...testAccess, userId },
  });
  process.env.MCP_API_TOKEN = token;
  if (configured === undefined) delete process.env.SERVICE_SPACE_ID; else process.env.SERVICE_SPACE_ID = configured;
  try { await run(scopes); }
  finally {
    restore();
    if (previous.token === undefined) delete process.env.MCP_API_TOKEN; else process.env.MCP_API_TOKEN = previous.token;
    if (previous.space === undefined) delete process.env.SERVICE_SPACE_ID; else process.env.SERVICE_SPACE_ID = previous.space;
  }
}

test("the MCP token stays in the operator's space, whatever the request asks for", async () => {
  for (const [configured, spaceId] of [[undefined, null], [testAccess.spaceId, testAccess.spaceId]] as const) await withService("owner", configured, async scopes => {
    assert.equal((await GET(request({ headers: { "x-finance-space": other } }), context)).status, 200);
    assert.deepEqual(scopes, [{ spaceId, actor: "service" }]);
  });
});

test("an unusable service space refuses the token instead of falling back to another one", async () => {
  for (const configured of [other, "not-a-uuid"]) await withService("owner", configured, async () => {
    for (const response of [await GET(request(), context), await POST(request({ method: "POST", body: "{}" }), context)]) {
      assert.equal(response.status, 503);
      assert.equal((await response.json()).error.code, "SPACE_UNAVAILABLE");
    }
  });
});

test("a database outage does not read as an invalid service token", async () => {
  await withService("owner", undefined, async () => {
    const outage = async () => { throw new Error("connection refused"); };
    const restore = useTestRuntime({ service: { listAccounts: outage } }, { serviceAccess: outage });
    try {
      assert.equal((await GET(request(), context)).status, 500);
      assert.equal((await POST(request({ method: "POST", body: "{}" }), context)).status, 503);
    } finally { restore(); }
  });
});

test("a read-only participation refuses writes before the finance service runs", async () => {
  await withService("viewer", undefined, async () => {
    assert.equal((await GET(request(), context)).status, 200);
    const response = await POST(request({ method: "POST", body: "{}" }), context);
    assert.equal(response.status, 403);
    assert.equal((await response.json()).error.code, "SPACE_READ_ONLY");
  });
});

test("a person reads only the space the request names, and an invalid one never reaches the finances", async t => {
  const scopes: FinanceScope[] = [];
  const api = openApi(t);
  setForTest(t, globalThis, { marvinFinanceRuntime: testRuntime(scope => {
    scopes.push(scope);
    return { service: { listAccounts: async () => { if (scope.spaceId === other) throw spaceForbidden(); return []; } } };
  }) });
  const read = async (space?: string) => { const { status, body } = await api.get("accounts", { headers: space === undefined ? {} : { "x-finance-space": space } }); return [status, body.error?.code]; };
  assert.deepEqual(await read(), [200, undefined]);
  assert.deepEqual(await read(testAccess.spaceId), [200, undefined]);
  assert.deepEqual(await read(other), [403, "SPACE_FORBIDDEN"]);
  const actor = { userId: testAccess.userId };
  assert.deepEqual(scopes.splice(0), [{ spaceId: null, actor }, { spaceId: testAccess.spaceId, actor }, { spaceId: other, actor }]);
  for (const invalid of ["", "1 OR 1=1"]) assert.deepEqual(await read(invalid), [403, "SPACE_FORBIDDEN"]);
  assert.deepEqual(scopes, []);
});

test("a requested space must be a known participation, and the token cannot administer spaces", async () => {
  await withService("owner", undefined, async () => {
    assert.equal((await requestedSpace(testAccess.userId, null))?.spaceId, testAccess.spaceId);
    for (const spaceId of [other, "", "1 OR 1=1"]) assert.equal(await requestedSpace(testAccess.userId, spaceId), null);
    const response = await readSpaces(new Request("http://localhost/api/spaces", { headers: { authorization: `Bearer ${token}` } }));
    assert.equal(response.status, 403);
  });
});
