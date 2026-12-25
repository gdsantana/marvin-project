import { spaceNameInputSchema } from "@finance/contracts";
import { withSpaceInput } from "@/server/spaces";

export async function PATCH(request: Request, { params }: { params: Promise<{ spaceId: string }> }) {
  return withSpaceInput(request, params, spaceNameInputSchema, (userId, spaces, { spaceId }, { name }) => spaces.rename(userId, spaceId, name));
}
