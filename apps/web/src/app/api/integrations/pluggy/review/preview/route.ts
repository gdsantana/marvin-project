import { pluggyReviewPreviewInputSchema } from "@finance/contracts";
import { pluggyApplication } from "@/server/pluggy/application";
import { pluggyBody, pluggyResponse, withPluggyWeb } from "@/server/pluggy/http";
import { previewPluggyDecision } from "@/server/pluggy/review";

export const runtime = "nodejs";

export async function POST(request: Request) {
  return withPluggyWeb(request, true, async userId => {
    const input = await pluggyBody(request, pluggyReviewPreviewInputSchema);
    return pluggyResponse(await previewPluggyDecision(userId, input, pluggyApplication()));
  });
}
