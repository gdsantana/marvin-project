import { cookies } from "next/headers";
import { readSession, SESSION_COOKIE } from "@/server/auth";
import { createFinanceEventStream } from "@/server/finance-events";
import { requestedSpace } from "@/server/http";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: Request) {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  // EventSource cannot send headers, so the space comes in the query string.
  const requested = new URL(request.url).searchParams.get("space");
  const readAccess = async (spaceId: string) => {
    const session = await readSession(token);
    return session ? requestedSpace(session.userId, spaceId) : null;
  };
  let spaceId: string;
  try {
    const session = await readSession(token);
    if (!session) return new Response(null, { status: 401 });
    const access = await requestedSpace(session.userId, requested);
    if (!access) return new Response(null, { status: 403 });
    spaceId = access.spaceId;
  } catch { return new Response(null, { status: 401 }); }

  // Each heartbeat checks the session and the participation again, so revocation also ends the stream.
  const stream = createFinanceEventStream(request.signal, spaceId, () => readAccess(spaceId));
  return new Response(stream, { headers: {
    "Content-Type": "text/event-stream; charset=utf-8",
    "Cache-Control": "no-cache, no-transform",
    "X-Accel-Buffering": "no",
  } });
}
