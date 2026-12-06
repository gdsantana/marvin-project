import assert from "node:assert/strict";
import { test } from "node:test";
import { decryptPluggySecret, encryptPluggySecret } from "./pluggy/secret";

const scope = { userId: "owner", clientId: "client" };
const env = { PLUGGY_ENCRYPTION_KEY: Buffer.alloc(32, 1).toString("base64url"), PLUGGY_ENCRYPTION_KEY_VERSION: "2" };

test("Pluggy credentials use random authenticated encryption bound to account and key version", () => {
  const plaintext = "credential-for-test";
  const encrypted = encryptPluggySecret(plaintext, scope, env);
  assert.ok(encrypted.startsWith("2."));
  assert.notEqual(encrypted, encryptPluggySecret(plaintext, scope, env));
  assert.ok(!encrypted.includes(plaintext));
  assert.equal(decryptPluggySecret(encrypted, scope, env), plaintext);
  assert.throws(() => decryptPluggySecret(encrypted, { ...scope, userId: "other" }, env), /recuperar/);
  assert.throws(() => decryptPluggySecret(encrypted, { ...scope, clientId: "other" }, env), /recuperar/);
  assert.throws(() => decryptPluggySecret(encrypted, scope, { ...env, PLUGGY_ENCRYPTION_KEY_VERSION: "3" }), /recuperar/);
  const pieces = encrypted.split(".");
  pieces[3] = (pieces[3]![0] === "a" ? "b" : "a") + pieces[3]!.slice(1);
  assert.throws(() => decryptPluggySecret(pieces.join("."), scope, env), /recuperar/);
  assert.throws(() => encryptPluggySecret(plaintext, scope, {}), /indisponível/);
});
