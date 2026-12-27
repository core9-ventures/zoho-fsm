import type { FieldErrors } from "@/lib/errors";
import { holdsMany } from "@/modules/ds/records/visit-photos";
import type { VisitStore, WaitingFile, WaitingVisit } from "./visit-store";

/**
 * The outbox of the visit form, made like the one of the technician app (mobile/src/local/outbox.ts): every save, photo,
 * video, start and submit is kept on the phone first and then sent, in that order. With a signal it goes out at once;
 * without one it waits and goes out when the signal is back.
 *
 * - A new visit and every file carry a key made on the phone. The portal does the same key only once, so an answer lost
 *   on the way never makes a second visit or a second photo.
 * - What the portal refuses stays here with the reason, until the person corrects or deletes it. No signal, a server
 *   error or an expired sign-in is not a refusal: it is tried again.
 */

export type Answer<T> = { ok: true; data: T } | { ok: false; error: string; fieldErrors?: FieldErrors };
export type FileAnswer = "sent" | "retry" | { refused: string };

/** The calls to the portal. They throw when it cannot be reached. */
export type Send = {
  save: (v: WaitingVisit) => Promise<Answer<{ code: string }>>;
  file: (code: string, f: WaitingFile) => Promise<FileAnswer>;
  submit: (code: string, v: WaitingVisit) => Promise<Answer<unknown>>;
};

export type Sent =
  | { state: "sent"; code: string }
  | { state: "waiting"; code: string | null }
  | { state: "refused"; code: string | null; error: string; fieldErrors?: FieldErrors };

const TRY_AGAIN = /something went wrong|sign(ed)? in|session|still being saved/i;
/** The answer to an earlier try was lost: the visit is in. */
const ALREADY = /already submitted/i;
const KEEP_LOOSE_DAYS = 14;

export function createOutbox(getStore: () => Promise<VisitStore>, send: Send) {
  let store: Promise<VisitStore> | null = null;
  const db = () => (store ??= getStore());
  const listeners = new Set<() => void>();
  const sentListeners = new Set<(visit: string, code: string, v: WaitingVisit) => void>();
  const changed = () => listeners.forEach((fn) => fn());
  /** One at a time, so the order is kept and nothing is sent twice from here. */
  let queue: Promise<unknown> = Promise.resolve();
  const inLine = <T>(run: () => Promise<T>): Promise<T> => {
    const next = queue.then(run, run);
    queue = next.catch(() => undefined);
    return next;
  };

  const visitOf = async (visit: string) => (await (await db()).visits()).find((v) => v.visit === visit);
  const filesOf = async (visit: string) => (await (await db()).files()).filter((f) => f.visit === visit);

  async function sendOne(visit: string): Promise<Sent> {
    const s = await db();
    let v = await visitOf(visit);
    if (!v) return { state: "waiting", code: null };
    const refuse = async (error: string, fieldErrors?: FieldErrors): Promise<Sent> => {
      await s.putVisit({ ...v!, error, fieldErrors });
      return { state: "refused", code: v!.code, error, fieldErrors };
    };
    const wait = (): Sent => ({ state: "waiting", code: v!.code });
    try {
      if (v.data) {
        const r = await send.save(v);
        if (!r.ok) return TRY_AGAIN.test(r.error) ? wait() : await refuse(r.error, r.fieldErrors);
        v = { ...v, code: r.data.code, data: null, begin: null, error: null, fieldErrors: undefined };
        await s.putVisit(v);
      }
      const code = v.code!;
      for (const f of await filesOf(visit)) {
        const r = await send.file(code, f);
        if (r === "retry") return wait();
        if (r !== "sent") {
          await s.putFile({ ...f, error: r.refused });
          return await refuse(`${f.name}: ${r.refused}`);
        }
        await s.dropFile(f.id);
        changed();
      }
      if (v.submit) {
        const r = await send.submit(code, v);
        if (!r.ok && !ALREADY.test(r.error)) return TRY_AGAIN.test(r.error) ? wait() : await refuse(r.error, r.fieldErrors);
      }
      await s.dropVisit(visit);
      sentListeners.forEach((fn) => fn(visit, code, v!));
      return { state: "sent", code };
    } catch {
      return wait();
    } finally {
      changed();
    }
  }

  return {
    subscribe(fn: () => void) {
      listeners.add(fn);
      return () => void listeners.delete(fn);
    },
    /** Told when a visit has reached the portal, also one sent in the background. */
    onSent(fn: (visit: string, code: string, v: WaitingVisit) => void) {
      sentListeners.add(fn);
      return () => void sentListeners.delete(fn);
    },
    async list(owner: string) {
      const s = await db();
      const [visits, files] = [await s.visits(), await s.files()];
      return { visits: visits.filter((v) => v.owner === owner), files: files.filter((f) => f.owner === owner) };
    },
    filesOf,
    visitOf,

    /** Keeps this version of the visit; a start or a submit that still waits stays with it. */
    put: (v: Omit<WaitingVisit, "at" | "error" | "fieldErrors">) =>
      inLine(async () => {
        const old = await visitOf(v.visit);
        await (await db()).putVisit({
          ...v,
          code: v.code ?? old?.code ?? null,
          data: v.data ?? old?.data ?? null,
          begin: old?.begin ?? v.begin,
          submit: v.submit ?? old?.submit ?? null,
          at: old?.at ?? Date.now(),
          error: null,
        });
        changed();
      }),

    addFile: async (f: Omit<WaitingFile, "id" | "at" | "error">) => {
      const s = await db();
      // Taken again before it was sent: only the new one goes.
      const old = f.slot && !holdsMany(f.slot) ? (await filesOf(f.visit)).filter((x) => x.slot === f.slot) : [];
      await s.putFile({ ...f, id: crypto.randomUUID(), at: Date.now(), error: null });
      for (const o of old) await s.dropFile(o.id);
      changed();
    },
    /** A new visit got its code: files that were not sent go on under it. */
    moveFiles: async (from: string, to: string) => {
      const s = await db();
      for (const f of await filesOf(from)) await s.putFile({ ...f, visit: to });
      changed();
    },
    dropFile: async (id: string) => {
      await (await db()).dropFile(id);
      changed();
    },
    /** Takes the visit off the list; its photos stay with the form unless `files` is set. */
    drop: (visit: string, files = false) =>
      inLine(async () => {
        const s = await db();
        await s.dropVisit(visit);
        if (files) for (const f of await filesOf(visit)) await s.dropFile(f.id);
        changed();
      }),

    /** Sends one visit now. */
    send: (visit: string) => inLine(() => sendOne(visit)),

    /** Sends what waits for this person in the open client. Refused ones wait for the person. */
    async sendAll(owner: string, customer: string) {
      const mine = (await (await db()).visits()).filter((v) => v.owner === owner && v.customer === customer && !v.error);
      for (const v of mine) if ((await inLine(() => sendOne(v.visit))).state === "waiting") return;
    },

    /** Photos of a new visit that was never saved are cleared after two weeks. */
    async sweep() {
      const s = await db();
      const known = new Set((await s.visits()).map((v) => v.visit));
      const old = Date.now() - KEEP_LOOSE_DAYS * 86_400_000;
      for (const f of await s.files()) if (!known.has(f.visit) && f.at < old) await s.dropFile(f.id);
    },
  };
}
