import { createHash, timingSafeEqual } from "node:crypto";
import { pluggyWebhookNoticeSchema } from "@finance/contracts";
import { readJsonBody } from "../../http";
import { noticeContext, requestPluggyCollection } from "./queue";

const maxBytes = 64 * 1024;

const answer = (status: number) => new Response(null, { status, headers: { "Cache-Control": "no-store" } });
const digest = (value: string) => createHash("sha256").update(value).digest();

/**
 * The only public route of Marvin. Pluggy Passport sends neither a signature nor custom headers, so the key goes in the address.
 * It never returns data, and a notice only says that something changed: the data is always read from the Pluggy API.
 * Pluggy does not retry 401 and 404, and does retry 5xx.
 */
export async function receivePluggyWebhook(request: Request) {
  const token = process.env.PLUGGY_WEBHOOK_TOKEN?.trim() ?? "";
  if (!/^[0-9a-f]{64}$/.test(token)) return answer(404);
  if (!timingSafeEqual(digest(new URL(request.url).searchParams.get("token") ?? ""), digest(token))) return answer(401);
  const body = await readJsonBody(request, maxBytes);
  if (!body.ok) return answer(body.status);
  const notice = pluggyWebhookNoticeSchema.safeParse(body.data);
  if (!notice.success || notice.data.event !== "item/updated") return answer(200);
  const { itemId, clientId } = notice.data;
  try {
    const context = await noticeContext();
    // Without a service space there is nothing to collect until the operator fixes it, so Pluggy tries again.
    if (!context) return answer(503);
    const { repository, settings } = context;
    if (!settings?.reconciliationEnabled || clientId && clientId !== settings.clientId) return answer(200);
    if (!(await repository.listConnections(settings.userId)).some(connection => connection.itemId === itemId)) return answer(200);
  } catch {
    return answer(503);
  }
  // Pluggy waits at most 10 seconds, so the collection runs after the answer.
  requestPluggyCollection();
  return answer(200);
}
