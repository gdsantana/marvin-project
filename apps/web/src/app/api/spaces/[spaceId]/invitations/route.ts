import { inviteParticipantSchema } from "@finance/contracts";
import { withSpaceInput } from "@/server/spaces";

export async function POST(request: Request, { params }: { params: Promise<{ spaceId: string }> }) {
  return withSpaceInput(request, params, inviteParticipantSchema, async (userId, spaces, { spaceId }, { username, role }) => ({ id: await spaces.invite(userId, spaceId, username, role) }));
}
