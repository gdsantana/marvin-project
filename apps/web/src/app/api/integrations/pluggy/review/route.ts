import { idempotencyKeySchema, pluggyReviewDecisionSchema } from "@finance/contracts";
import { pluggyApplication } from "@/server/pluggy/application";
import { pluggyBody, PluggyHttpError, pluggyResponse, withPluggyWeb } from "@/server/pluggy/http";
import { confirmPluggyDecision, listPluggyReview } from "@/server/pluggy/review";

export const runtime = "nodejs";

export async function GET(request: Request) {
  return withPluggyWeb(request, false, async userId => pluggyResponse(await listPluggyReview(userId, pluggyApplication().repository)));
}

export async function POST(request: Request) {
  return withPluggyWeb(request, true, async userId => {
    if (!idempotencyKeySchema.safeParse(request.headers.get("Idempotency-Key")).success) {
      throw new PluggyHttpError("IDEMPOTENCY_KEY_REQUIRED", "Envie uma chave Idempotency-Key válida.", 400);
    }
    const { previewId } = await pluggyBody(request, pluggyReviewDecisionSchema);
    return pluggyResponse(await confirmPluggyDecision(userId, previewId, pluggyApplication().repository));
  });
}
