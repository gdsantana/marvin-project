import { apiError, authorize } from "@/server/http";
import { sendPluggySync } from "@/server/pluggy/sync/http";

export const runtime = "nodejs";

export async function POST(request: Request) {
  try {
    const access = await authorize(request, true);
    if (!access.ok) return access.response;
    if (access.client !== "web") return apiError("FORBIDDEN", "Entre pela interface para conferir seus lançamentos.", 403);
    return await sendPluggySync(request, access.userId);
  } catch {
    return apiError("PLUGGY_UNAVAILABLE", "Não foi possível verificar os lançamentos da Pluggy.", 503);
  }
}
