import type { SessionUser } from "@/modules/auth/auth.schema";

/**
 * Signing in without a signal. After each successful online sign-in of a technician the phone keeps a salted hash of
 * the password (PBKDF2, never the password itself) and the user's profile, in the phone's local storage. When the
 * server cannot be reached, the typed password is checked against that hash and the technician opens the saved jobs.
 * The server sign-in is repeated quietly at the first call that has a signal (see http.ts).
 */

const KEY = "fs.offlineLogin";
const ITERATIONS = 150_000;

type Saved = { email: string; salt: string; hash: string; user: SessionUser };

const hex = (b: ArrayBuffer | Uint8Array) =>
  Array.from(b instanceof Uint8Array ? b : new Uint8Array(b), (x) => x.toString(16).padStart(2, "0")).join("");
const unhex = (s: string) => new Uint8Array((s.match(/.{2}/g) ?? []).map((h) => parseInt(h, 16)));
const norm = (email: string) => email.trim().toLowerCase();

async function derive(password: string, salt: Uint8Array): Promise<string | null> {
  if (typeof crypto === "undefined" || !crypto.subtle) return null;
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt: salt as BufferSource, iterations: ITERATIONS },
    key,
    256,
  );
  return hex(bits);
}

function read(): Saved | null {
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? (JSON.parse(raw) as Saved) : null;
  } catch {
    return null;
  }
}

export const offlineLogin = {
  /** Remembers this sign-in for offline use (replaces any earlier one). */
  async remember(email: string, password: string, user: SessionUser): Promise<void> {
    try {
      const salt = crypto.getRandomValues(new Uint8Array(16));
      const hash = await derive(password, salt);
      if (!hash) return;
      localStorage.setItem(KEY, JSON.stringify({ email: norm(email), salt: hex(salt), hash, user } satisfies Saved));
    } catch {
      /* storage blocked: sign-in then needs a signal */
    }
  },

  /** Is there an offline sign-in saved for this email? */
  has(email: string): boolean {
    return read()?.email === norm(email);
  },

  /** The saved user when the email and password match, else null. */
  async verify(email: string, password: string): Promise<SessionUser | null> {
    const saved = read();
    if (!saved || saved.email !== norm(email)) return null;
    const hash = await derive(password, unhex(saved.salt));
    return hash !== null && hash === saved.hash ? saved.user : null;
  },

  forget() {
    try {
      localStorage.removeItem(KEY);
    } catch {
      /* ignore */
    }
  },
};
