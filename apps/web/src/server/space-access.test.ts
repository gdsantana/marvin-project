import assert from "node:assert/strict";
import { test } from "node:test";
import type { SpaceAccess } from "@finance/db";
import { GET, POST } from "../app/api/v1/[...path]/route";
import { GET as readSpaces } from "../app/api/spaces/route";
import { requestedSpace } from "./http";
import { testAccess, useTestRuntime } from "./test-runtime";

const token = "space-access-test-token-with-32-bytes-or-more";
const other = "c1a6b0c4-3a52-4b0e-9a7a-0f5b8f7c1dff";
const context = { params: Promise.resolve({ path: ["accounts"] }) };
const request = (init: RequestInit = {}) => new Request("http://localhost/api/v1/accounts", { ...init, headers: { authorization: `Bearer ${token}`, ...init.headers } });

async function withService(role: SpaceAccess["role"], configured: string | undefined, run: (requested: (string | undefined)[]) => Promise<void>) {
  const previous = { token: process.env.MCP_API_TOKEN, space: process.env.SERVICE_SPACE_ID };
  const requested: (string | undefined)[] = [];
  const restore = useTestRuntime({ service: { listAccounts: async () => [], transactionHistory: async () => [] } }, {
    serviceAccess: async spaceId => { requested.push(spaceId); return spaceId === other ? null : { ...testAccess, role }; },
    access: async (userId, spaceId) => spaceId === other ? null : { ...testAccess, userId },
  });
  process.env.MCP_API_TOKEN = token;
  if (configured === undefined) delete process.env.SERVICE_SPACE_ID; else process.env.SERVICE_SPACE_ID = configured;
  try { await run(requested); }
  finally {
    restore();
    if (previous.token === undefined) delete process.env.MCP_API_TOKEN; else process.env.MCP_API_TOKEN = previous.token;
    if (previous.space === undefined) delete process.env.SERVICE_SPACE_ID; else process.env.SERVICE_SPACE_ID = previous.space;
  }
}

test("the MCP token stays in the operator's space, whatever the request asks for", async () => {
  await withService("owner", undefined, async requested => {
    assert.equal((await GET(request({ headers: { "x-finance-space": other } }), context)).status, 200);
    assert.deepEqual(requested, [undefined]);
  });
  await withService("owner", testAccess.spaceId, async requested => {
    assert.equal((await GET(request(), context)).status, 200);
    assert.deepEqual(requested, [testAccess.spaceId]);
  });
});

test("an unusable service space refuses the token instead of falling back to another one", async () => {
  for (const configured of [other, "not-a-uuid"]) await withService("owner", configured, async () => {
    const response = await GET(request(), context);
    assert.equal(response.status, 503);
    assert.equal((await response.json()).error.code, "SPACE_UNAVAILABLE");
  });
});

test("a database outage does not read as an invalid service token", async () => {
  await withService("owner", undefined, async () => {
    const restore = useTestRuntime({ service: {} }, { serviceAccess: async () => { throw new Error("connection refused"); } });
    try { assert.equal((await GET(request(), context)).status, 503); } finally { restore(); }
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

test("a requested space must be a known participation, and the token cannot administer spaces", async () => {
  await withService("owner", undefined, async () => {
    assert.equal((await requestedSpace(testAccess.userId, null))?.spaceId, testAccess.spaceId);
    for (const spaceId of [other, "", "1 OR 1=1"]) assert.equal(await requestedSpace(testAccess.userId, spaceId), null);
    const response = await readSpaces(new Request("http://localhost/api/spaces", { headers: { authorization: `Bearer ${token}` } }));
    assert.equal(response.status, 403);
  });
});
