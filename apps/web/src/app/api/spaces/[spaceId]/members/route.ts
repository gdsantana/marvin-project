import { withSpaceInput } from "@/server/spaces";

export async function GET(request: Request, { params }: { params: Promise<{ spaceId: string }> }) {
  return withSpaceInput(request, params, null, (userId, spaces, { spaceId }) => spaces.participants(userId, spaceId));
}
