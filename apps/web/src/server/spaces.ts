import { idSchema } from "@finance/contracts";
import type { z } from "zod";
import { spaceApplication } from "./finance";
import { apiError, authenticate, domainErrorResponse, readJsonBody } from "./http";

type Spaces = ReturnType<typeof spaceApplication>;

function noStore(response: Response) {
  response.headers.set("Cache-Control", "no-store");
  return response;
}

/** Spaces and participants belong to people, so service credentials never reach these routes. */
export async function withSpaces(request: Request, handler: (userId: string, spaces: Spaces) => Promise<unknown>) {
  try {
    const caller = await authenticate(request, request.method !== "GET");
    if (!caller.ok) return noStore(caller.response);
    if (caller.client !== "web") return noStore(apiError("FORBIDDEN", "Entre pela interface para administrar espaços.", 403));
    const data = await handler(caller.userId, spaceApplication());
    return noStore(data instanceof Response ? data : Response.json({ ok: true, data: data ?? null }));
  } catch (error) { return noStore(domainErrorResponse(error)); }
}

/** Resolves path identifiers and an optional body before running the action, answering the invalid cases. */
export async function withSpaceInput<Key extends string, Schema extends z.ZodType>(
  request: Request, params: Promise<Record<Key, string>>, schema: Schema | null,
  action: (userId: string, spaces: Spaces, ids: Record<Key, string>, input: z.infer<Schema>) => Promise<unknown>,
) {
  return withSpaces(request, async (userId, spaces) => {
    const ids = await params;
    if (!Object.values(ids).every(id => idSchema.safeParse(id).success)) return apiError("NOT_FOUND", "Registro não encontrado.", 404);
    if (!schema) return action(userId, spaces, ids, undefined as z.infer<Schema>);
    const body = await readJsonBody(request, 2048);
    const input = body.ok ? schema.safeParse(body.data) : null;
    if (!input?.success) return apiError("VALIDATION_ERROR", "Confira os campos informados.", body.ok ? 400 : body.status);
    return action(userId, spaces, ids, input.data);
  });
}
