import { apiError, serviceSpace, serviceSpaceUnavailable } from "@/server/http";
import { pluggyBearerIsValid } from "@/server/pluggy/auth";
import { collectOthers } from "@/server/pluggy/participants";
import { readPluggyTrigger, sendPluggySync } from "@/server/pluggy/sync/http";

export const runtime = "nodejs";

export async function POST(request: Request) {
  if (!pluggyBearerIsValid(request, "sync")) return apiError("UNAUTHENTICATED", "Credencial de conferência inválida.", 401);
  try {
    const input = await readPluggyTrigger(request);
    if (!input.ok) return input.response;
    const trigger = { requestId: input.requestId, scheduled: true };
    const access = await serviceSpace();
    // The answer is about the service space, the only one the agent sees. The others neither delay it nor depend on it.
    void collectOthers(access, trigger).catch(() => console.error("[pluggy-sync] could not list the participants"));
    return access ? await sendPluggySync(access, trigger, request.signal) : serviceSpaceUnavailable();
  } catch {
    return apiError("PLUGGY_UNAVAILABLE", "Não foi possível verificar os lançamentos da Pluggy.", 503);
  }
}
