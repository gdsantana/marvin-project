import { pluggyCronTriggerSchema } from "@finance/contracts";
import { apiError, readJsonBody } from "@/server/http";
import type { SpaceAccess } from "@finance/db";
import { collectFor } from "../participants";

export async function readPluggyTrigger(request: Request) {
  const body = await readJsonBody(request, 1024);
  if (!body.ok) return { ok: false as const, response: apiError("VALIDATION_ERROR", "Confira os campos informados.", body.status) };
  const trigger = pluggyCronTriggerSchema.safeParse(body.data);
  if (!trigger.success) return { ok: false as const, response: apiError("VALIDATION_ERROR", "Informe um identificador válido para a conferência.", 400) };
  return { ok: true as const, requestId: trigger.data.requestId };
}

export async function sendPluggySync(access: SpaceAccess, trigger: { requestId: string; scheduled: boolean }, signal: AbortSignal) {
  const data = await collectFor(access, trigger, signal);
  return Response.json({ ok: true, data }, { headers: { "Cache-Control": "no-store" } });
}
