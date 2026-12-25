import { pluggyReviewPreviewInputSchema } from "@finance/contracts";
import { pluggyBody, pluggyResponse, withPluggyWeb } from "@/server/pluggy/http";
import { previewPluggyDecision } from "@/server/pluggy/review";

export const runtime = "nodejs";

export async function POST(request: Request) {
  return withPluggyWeb(request, true, async (userId, context) => {
    const input = await pluggyBody(request, pluggyReviewPreviewInputSchema);
    return pluggyResponse(await previewPluggyDecision(userId, input, context));
  });
}
