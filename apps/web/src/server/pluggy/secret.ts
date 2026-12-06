import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

type Scope = { userId: string; clientId: string };
type Environment = Readonly<Record<string, string | undefined>>;

function encryptionKey(env: Environment) {
  const version = env.PLUGGY_ENCRYPTION_KEY_VERSION ?? "1";
  const encoded = env.PLUGGY_ENCRYPTION_KEY;
  const key = Buffer.from(encoded ?? "", "base64url");
  if (key.length !== 32 || key.toString("base64url") !== encoded || !/^[1-9]\d{0,8}$/.test(version)) {
    throw new Error("Chave de cifragem da Pluggy indisponível.");
  }
  return { version, key };
}

const associatedData = ({ userId, clientId }: Scope, version: string) =>
  Buffer.from(JSON.stringify(["marvin/pluggy", userId, clientId, version]));

export function encryptPluggySecret(secret: string, scope: Scope, env: Environment = process.env) {
  if (secret.length === 0 || secret.length > 1024) throw new Error("Credencial Pluggy inválida.");
  const { key, version } = encryptionKey(env);
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, nonce);
  cipher.setAAD(associatedData(scope, version));
  const ciphertext = Buffer.concat([cipher.update(secret, "utf8"), cipher.final()]);
  return [version, nonce.toString("base64url"), cipher.getAuthTag().toString("base64url"), ciphertext.toString("base64url")].join(".");
}

export function decryptPluggySecret(envelope: string, scope: Scope, env: Environment = process.env) {
  const { key, version } = encryptionKey(env);
  try {
    const parsed = /^([1-9]\d{0,8})\.([A-Za-z0-9_-]{16})\.([A-Za-z0-9_-]{22})\.([A-Za-z0-9_-]{2,6144})$/.exec(envelope);
    if (!parsed || parsed[1] !== version) throw new Error();
    const [, , nonce, tag, text] = parsed;
    const authenticationTag = Buffer.from(tag!, "base64url");
    const ciphertext = Buffer.from(text!, "base64url");
    if (authenticationTag.toString("base64url") !== tag || ciphertext.toString("base64url") !== text) throw new Error();
    const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(nonce!, "base64url"));
    decipher.setAAD(associatedData(scope, version));
    decipher.setAuthTag(authenticationTag);
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8");
  } catch {
    throw new Error("Não foi possível recuperar a credencial Pluggy.");
  }
}
