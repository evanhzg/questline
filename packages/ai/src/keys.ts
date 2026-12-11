// Friends' own API keys (7.5). A key is sealed with the key runner's public key: the website, which
// takes the key, can seal but never open it; only the key runner, which holds the private key in a file
// no other service reads, can. X25519 agreement with a fresh key per seal, HKDF-SHA256, AES-256-GCM.
//
// Sealed form: "v1.<ephemeral public key>.<iv>.<ciphertext>.<tag>", each part base64url.
import {
  createCipheriv,
  createDecipheriv,
  createPrivateKey,
  createPublicKey,
  diffieHellman,
  generateKeyPairSync,
  hkdfSync,
  randomBytes,
  type KeyObject,
} from "node:crypto";

const INFO = Buffer.from("questline api key v1");
const b64 = (b: Buffer) => b.toString("base64url");

export class KeyError extends Error {}

/** A new key pair, as PEM text: the public one for the website, the private one for the key runner. */
export function generateKeyPair(): { publicKey: string; privateKey: string } {
  const { publicKey, privateKey } = generateKeyPairSync("x25519");
  return {
    publicKey: publicKey.export({ type: "spki", format: "pem" }).toString(),
    privateKey: privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
  };
}

/** PEM in an environment variable is often written on one line with literal "\n". */
const pem = (text: string) => text.replace(/\\n/g, "\n").trim();
/**
 * A key as PEM, or as one line of base64 DER (what deploy/key-runner.sh writes: no spaces or newlines,
 * so it is safe in an environment file read by bash and by systemd).
 */
const der = (text: string) => !text.includes("-----BEGIN");
const publicOf = (text: string) =>
  der(text)
    ? createPublicKey({ key: Buffer.from(text.trim(), "base64"), format: "der", type: "spki" })
    : createPublicKey(pem(text));
const privateOf = (text: string) =>
  der(text)
    ? createPrivateKey({ key: Buffer.from(text.trim(), "base64"), format: "der", type: "pkcs8" })
    : createPrivateKey(pem(text));

const derive = (shared: Buffer, eph: Buffer) =>
  Buffer.from(hkdfSync("sha256", shared, eph, INFO, 32));

/** Seals a secret for the holder of the private key. Each call gives a different result. */
export function sealKey(secret: string, publicKeyPem: string): string {
  let recipient: KeyObject;
  try {
    recipient = publicOf(publicKeyPem);
  } catch {
    throw new KeyError("The key runner's public key cannot be read.");
  }
  if (recipient.asymmetricKeyType !== "x25519")
    throw new KeyError("The key runner's public key is not an X25519 key.");
  const { publicKey, privateKey } = generateKeyPairSync("x25519");
  const eph = publicKey.export({ type: "spki", format: "der" });
  const key = derive(diffieHellman({ privateKey, publicKey: recipient }), eph);
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const ct = Buffer.concat([cipher.update(secret, "utf8"), cipher.final()]);
  return ["v1", b64(eph), b64(iv), b64(ct), b64(cipher.getAuthTag())].join(".");
}

/** Opens a sealed secret. Throws KeyError when it was not sealed for this key or was changed. */
export function openKey(sealed: string, privateKeyPem: string): string {
  const parts = sealed.split(".");
  if (parts.length !== 5 || parts[0] !== "v1") throw new KeyError("Not a sealed key.");
  const [eph, iv, ct, tag] = parts.slice(1).map((p) => Buffer.from(p, "base64url")) as [
    Buffer,
    Buffer,
    Buffer,
    Buffer,
  ];
  try {
    const privateKey = privateOf(privateKeyPem);
    const ephKey = createPublicKey({ key: eph, format: "der", type: "spki" });
    const key = derive(diffieHellman({ privateKey, publicKey: ephKey }), eph);
    const decipher = createDecipheriv("aes-256-gcm", key, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(ct), decipher.final()]).toString("utf8");
  } catch {
    throw new KeyError("The sealed key cannot be opened with this private key.");
  }
}

/** An Anthropic API key, as Anthropic writes them. Checked before sealing; nothing else is accepted. */
export const ANTHROPIC_KEY = /^sk-ant-[A-Za-z0-9_-]{20,200}$/;

/** What the page shows of a saved key: its last four characters. */
export const keyHint = (key: string) => `…${key.slice(-4)}`;
