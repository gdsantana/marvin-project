import { receivePluggyWebhook } from "@/server/pluggy/webhook";

export const runtime = "nodejs";

export function POST(request: Request) {
  return receivePluggyWebhook(request);
}
