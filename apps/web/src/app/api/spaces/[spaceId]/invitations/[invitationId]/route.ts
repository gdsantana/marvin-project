import { withSpaceInput } from "@/server/spaces";

export async function DELETE(request: Request, { params }: { params: Promise<{ spaceId: string; invitationId: string }> }) {
  return withSpaceInput(request, params, null, (userId, spaces, { spaceId, invitationId }) => spaces.cancelInvitation(userId, spaceId, invitationId));
}
