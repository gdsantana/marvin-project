import assert from "node:assert/strict";
import test from "node:test";
import { pluggyBearerIsValid } from "./pluggy/auth";

const env = {
  PLUGGY_SYNC_TOKEN: "s".repeat(48),
  PLUGGY_AGENT_API_TOKEN: "p".repeat(48),
  MCP_API_TOKEN: "m".repeat(48),
};

const request = (token: string) => new Request("https://marvin.test", { headers: { Authorization: `Bearer ${token}` } });

test("Pluggy service credentials authorize only the matching scope", () => {
  assert.equal(pluggyBearerIsValid(request(env.PLUGGY_SYNC_TOKEN), "sync", env), true);
  assert.equal(pluggyBearerIsValid(request(env.PLUGGY_SYNC_TOKEN), "agent", env), false);
  assert.equal(pluggyBearerIsValid(request(env.PLUGGY_AGENT_API_TOKEN), "agent", env), true);
  assert.equal(pluggyBearerIsValid(request(env.MCP_API_TOKEN), "sync", env), false);
  assert.equal(pluggyBearerIsValid(request(env.MCP_API_TOKEN), "agent", env), false);
});

test("Pluggy service refuses ambiguous or short credential configuration", () => {
  assert.equal(pluggyBearerIsValid(request(env.MCP_API_TOKEN), "sync", { ...env, PLUGGY_SYNC_TOKEN: env.MCP_API_TOKEN }), false);
  assert.equal(pluggyBearerIsValid(request(env.PLUGGY_SYNC_TOKEN), "agent", { ...env, PLUGGY_AGENT_API_TOKEN: env.PLUGGY_SYNC_TOKEN }), false);
  assert.equal(pluggyBearerIsValid(request("weak"), "sync", { ...env, PLUGGY_SYNC_TOKEN: "weak" }), false);
});
