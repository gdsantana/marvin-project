import assert from "node:assert/strict";
import test from "node:test";
import { z } from "zod";
import { WebApiClient } from "./api-client.js";
import { bearerTokenIsValid } from "./auth.js";

const ready = z.object({ ready: z.boolean() });

test("o cliente envia credencial e chave, e recusa escrita sem idempotência antes de chamar a API", async () => {
  const sent: Array<[url: string, headers: Record<string, string>]> = [];
  const client = new WebApiClient("http://web:3000/api", "api-secret", async (input, init) => {
    sent.push([String(input), Object.fromEntries(new Headers(init?.headers))]);
    return Response.json({ ok: true, data: { ready: true } });
  });
  await assert.rejects(client.request("write", ready, { method: "POST", body: {} }), /idempotência/);
  assert.equal(sent.length, 0);
  assert.deepEqual(await client.request("/read", ready), { ready: true });
  await client.request("write", ready, { method: "POST", body: {}, idempotencyKey: "request-1" });
  await client.request("preview", ready, { method: "POST", body: {}, allowWithoutIdempotency: true });
  const authorization = "Bearer api-secret", json = { authorization, "content-type": "application/json" };
  assert.deepEqual(sent, [
    ["http://web:3000/api/read", { authorization }],
    ["http://web:3000/api/write", { ...json, "idempotency-key": "request-1" }],
    ["http://web:3000/api/preview", json],
  ]);
});

test("falhas da API mantêm status e código, e respostas fora do contrato são recusadas", async () => {
  const answer = (response: Response) => new WebApiClient("https://web/api/", "api-secret", async () => response).request("read", ready);
  await assert.rejects(answer(Response.json({ ok: false, error: { code: "IDEMPOTENCY_CONFLICT", message: "Chave reutilizada" } }, { status: 409 })),
    { name: "WebApiError", status: 409, code: "IDEMPOTENCY_CONFLICT", message: "Chave reutilizada" });
  await assert.rejects(answer(Response.json({ ok: true, data: { ready: true } }, { status: 500 })), { status: 500, message: "Falha na API" });
  for (const response of [new Response("<html>", { status: 502 }), Response.json({ ok: true, data: { ready: "yes" } }, { status: 502 })]) {
    await assert.rejects(answer(response), { status: 502, message: "A API retornou uma resposta inválida" });
  }
  assert.throws(() => new WebApiClient("ftp://web/api/", "api-secret"), /HTTP ou HTTPS/);
  assert.throws(() => new WebApiClient("http://web/api/", ""), /MCP_API_TOKEN/);
});

test("sem credencial configurada nenhum token é aceito", () => {
  assert.equal(bearerTokenIsValid("Bearer correct-token", "correct-token"), true);
  for (const [header, configured] of [["Bearer wrong-tokens", "correct-token"], ["correct-token", "correct-token"], [undefined, "correct-token"], ["Bearer correct-token", undefined], ["Bearer ", ""]] as const) {
    assert.equal(bearerTokenIsValid(header, configured), false, `${header}`);
  }
});
