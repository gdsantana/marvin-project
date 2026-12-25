import { spaceNameInputSchema } from "@finance/contracts";
import { withSpaceInput, withSpaces } from "@/server/spaces";

export async function GET(request: Request) {
  return withSpaces(request, (userId, spaces) => spaces.overview(userId));
}

export async function POST(request: Request) {
  return withSpaceInput(request, Promise.resolve({}), spaceNameInputSchema, async (userId, spaces, _ids, { name }) => ({ id: await spaces.create(userId, name) }));
}
