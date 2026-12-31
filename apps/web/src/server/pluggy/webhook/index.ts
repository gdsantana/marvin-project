import { createHash, timingSafeEqual } from "node:crypto";
import { pluggyWebhookNoticeSchema } from "@finance/contracts";
import { readJsonBody } from "../../http";
import { connectionReaders } from "../participants";
import { requestPluggyCollection } from "./queue";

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
  if (!itemId) return answer(200);
  try {
    // Pluggy waits at most 10 seconds, so the collections run after the answer.
    for (const reader of await connectionReaders(itemId, clientId)) requestPluggyCollection(reader);
  } catch {
    return answer(503);
  }
  return answer(200);
}
