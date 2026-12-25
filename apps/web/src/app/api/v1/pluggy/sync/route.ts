import { apiError, serviceSpace, serviceSpaceUnavailable } from "@/server/http";
import { pluggyBearerIsValid } from "@/server/pluggy/auth";
import { sendPluggySync } from "@/server/pluggy/sync/http";

export const runtime = "nodejs";

export async function POST(request: Request) {
  if (!pluggyBearerIsValid(request, "sync")) return apiError("UNAUTHENTICATED", "Credencial de conferência inválida.", 401);
  try {
    const access = await serviceSpace();
    return access ? await sendPluggySync(request, access, true) : serviceSpaceUnavailable();
  } catch {
    return apiError("PLUGGY_UNAVAILABLE", "Não foi possível verificar os lançamentos da Pluggy.", 503);
  }
}
