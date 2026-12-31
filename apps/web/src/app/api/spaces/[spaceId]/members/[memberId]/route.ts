import { changeSpaceRoleSchema } from "@finance/contracts";
import { notifyFinanceChanges } from "@/server/finance-events";
import { withSpaceInput } from "@/server/spaces";

type Context = { params: Promise<{ spaceId: string; memberId: string }> };

// Open screens of this space reload, so the new access shows without waiting for a heartbeat.
export async function PATCH(request: Request, { params }: Context) {
  return withSpaceInput(request, params, changeSpaceRoleSchema, async (userId, spaces, { spaceId, memberId }, { role }) => {
    await spaces.changeRole(userId, spaceId, memberId, role);
    notifyFinanceChanges(spaceId);
  });
}

export async function DELETE(request: Request, { params }: Context) {
  return withSpaceInput(request, params, null, async (userId, spaces, { spaceId, memberId }) => {
    await spaces.removeMember(userId, spaceId, memberId);
    notifyFinanceChanges(spaceId);
  });
}
