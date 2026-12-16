import { timingSafeEqual } from "node:crypto";

type PluggyScope = "sync" | "agent";

type PluggyAuthEnv = { [key: string]: string | undefined };

export function pluggyBearerIsValid(request: Request, scope: PluggyScope, env: PluggyAuthEnv = process.env) {
  const expected = scope === "sync" ? env.PLUGGY_SYNC_TOKEN : env.PLUGGY_AGENT_API_TOKEN;
  const other = scope === "sync" ? env.PLUGGY_AGENT_API_TOKEN : env.PLUGGY_SYNC_TOKEN;
  const supplied = request.headers.get("authorization")?.match(/^Bearer\s+([^\s]+)$/i)?.[1];
  if (!expected || !supplied || expected === other || expected === env.MCP_API_TOKEN) return false;
  const expectedBytes = Buffer.from(expected);
  const suppliedBytes = Buffer.from(supplied);
  return expectedBytes.length >= 32
    && expectedBytes.length === suppliedBytes.length
    && timingSafeEqual(expectedBytes, suppliedBytes);
}
