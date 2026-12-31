import { apiError, authorizeWeb } from "@/server/http";
import { readPluggyTrigger, sendPluggySync } from "@/server/pluggy/sync/http";

export const runtime = "nodejs";

export async function POST(request: Request) {
  try {
    const access = await authorizeWeb(request, true);
    if (!access.ok) return access.response;
    const trigger = await readPluggyTrigger(request);
    return trigger.ok ? await sendPluggySync(access, { requestId: trigger.requestId, scheduled: false }, request.signal) : trigger.response;
  } catch {
    return apiError("PLUGGY_UNAVAILABLE", "Não foi possível verificar os lançamentos da Pluggy.", 503);
  }
}
