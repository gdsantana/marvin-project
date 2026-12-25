import { apiError, authorizeWeb } from "@/server/http";
import { sendPluggySync } from "@/server/pluggy/sync/http";

export const runtime = "nodejs";

export async function POST(request: Request) {
  try {
    const access = await authorizeWeb(request, true);
    if (!access.ok) return access.response;
    return await sendPluggySync(request, access, false);
  } catch {
    return apiError("PLUGGY_UNAVAILABLE", "Não foi possível verificar os lançamentos da Pluggy.", 503);
  }
}
