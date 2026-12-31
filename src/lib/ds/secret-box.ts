import "server-only";
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

/**
 * Encrypts small secrets kept in the database (e.g. the Zoho Desk connection), so the database, its backups and the
 * activity log only ever hold ciphertext. AES-256-GCM with a key derived from AUTH_SECRET, which lives only in the
 * server's .env. Changing AUTH_SECRET makes stored secrets unreadable: they then have to be entered again.
 *
 * FSM merge: the key comes from DSJOB_SECRET (set it to ds-job's AUTH_SECRET), so the Zoho connection ds-job saved
 * still opens here, exactly as in ds-job. Without it, FSM's AUTH_SECRET is used and Zoho has to be connected again.
 */
const PREFIX = "v1";
const key = () => {
  const s = process.env.DSJOB_SECRET || process.env.AUTH_SECRET;
  if (!s || s.length < 32) throw new Error("DSJOB_SECRET (or AUTH_SECRET) is not set");
  return createHash("sha256").update(`drivesense-secret-box:${s}`).digest();
};

export function seal(plain: unknown): string {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key(), iv);
  const body = Buffer.concat([c.update(JSON.stringify(plain), "utf8"), c.final()]);
  return [PREFIX, iv.toString("base64"), c.getAuthTag().toString("base64"), body.toString("base64")].join(":");
}

/** The same for a whole file: 12 bytes iv, 16 bytes tag, then the content. */
export function sealBytes(plain: Buffer): Buffer {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key(), iv);
  const body = Buffer.concat([c.update(plain), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), body]);
}
/** Throws when the file was changed, or sealed with another secret. */
export function openBytes(sealed: Buffer): Buffer {
  const d = createDecipheriv("aes-256-gcm", key(), sealed.subarray(0, 12), { authTagLength: 16 });
  d.setAuthTag(sealed.subarray(12, 28));
  return Buffer.concat([d.update(sealed.subarray(28)), d.final()]);
}

/** The sealed value, or null when it is missing, tampered with, or sealed with another AUTH_SECRET. */
export function open<T>(sealed: unknown): T | null {
  if (typeof sealed !== "string") return null;
  const [v, iv, tag, body] = sealed.split(":");
  if (v !== PREFIX || !iv || !tag || !body) return null;
  try {
    const d = createDecipheriv("aes-256-gcm", key(), Buffer.from(iv, "base64"));
    d.setAuthTag(Buffer.from(tag, "base64"));
    const plain = Buffer.concat([d.update(Buffer.from(body, "base64")), d.final()]).toString("utf8");
    return JSON.parse(plain) as T;
  } catch {
    return null;
  }
}
