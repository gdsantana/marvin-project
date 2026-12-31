import { z } from "zod";
import { apiError, authorizeWeb, authorizeWebRead, domainErrorResponse, readJsonBody } from "../http";
import { pluggyApplication, type PluggyApplication } from "./application";
import { domainErrorOf } from "../../lib/api-errors";
import { PluggyClientError } from "./client";

export class PluggyHttpError extends Error {
  constructor(readonly code: string, message: string, readonly status: number) {
    super(message);
  }
}

export async function pluggyBody<T>(request: Request, schema: z.ZodType<T>, maxBytes = 16_384) {
  const body = await readJsonBody(request, maxBytes);
  if (!body.ok) throw new PluggyHttpError("VALIDATION_ERROR", "Confira os campos informados.", body.status);
  const parsed = schema.safeParse(body.data);
  if (!parsed.success) throw new PluggyHttpError("VALIDATION_ERROR", "Confira os campos informados.", 400);
  return parsed.data;
}

export function pluggyResponse(data: unknown, status = 200) {
  return Response.json({ ok: true, data }, { status, headers: { "Cache-Control": "no-store" } });
}

export function pluggyError(error: unknown) {
  const response = error instanceof PluggyHttpError
    ? apiError(error.code, error.message, error.status)
    : domainErrorOf(error)
      ? domainErrorResponse(error)
    : error instanceof PluggyClientError
      ? apiError("PLUGGY_ERROR", error.message, ["unauthorized", "forbidden", "unsupported_connector", "unverified_connector", "not_found"].includes(error.code) ? 422 : 503)
      : apiError("PLUGGY_UNAVAILABLE", "Não foi possível concluir a solicitação à Pluggy.", 503);
  response.headers.set("Cache-Control", "no-store");
  return response;
}

export async function withPluggyWeb(request: Request, write: boolean, handler: (userId: string, context: PluggyApplication & { spaceId: string; username: string }) => Promise<Response>) {
  try {
    const access = await authorizeWeb(request, write);
    if (!access.ok) {
      access.response.headers.set("Cache-Control", "no-store");
      return access.response;
    }
    return await handler(access.userId, { ...pluggyApplication(access.scope), spaceId: access.spaceId, username: access.username });
  } catch (error) {
    return pluggyError(error);
  }
}

/** For reads that only use the repository, which checks the participation in its own transaction. */
export async function withPluggyWebRead(request: Request, handler: (userId: string, application: PluggyApplication) => Promise<Response>) {
  try {
    const access = await authorizeWebRead(request);
    if (!access.ok) {
      access.response.headers.set("Cache-Control", "no-store");
      return access.response;
    }
    return await handler(access.userId, pluggyApplication(access.scope));
  } catch (error) {
    return pluggyError(error);
  }
}
