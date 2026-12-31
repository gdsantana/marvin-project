import { answerInvitationSchema } from "@finance/contracts";
import { withSpaceInput } from "@/server/spaces";

export async function POST(request: Request, { params }: { params: Promise<{ invitationId: string }> }) {
  return withSpaceInput(request, params, answerInvitationSchema, async (userId, spaces, { invitationId }, { accept }) => ({ spaceId: await spaces.answerInvitation(userId, invitationId, accept) }));
}
