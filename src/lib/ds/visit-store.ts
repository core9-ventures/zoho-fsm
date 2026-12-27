import type { FieldErrors } from "@/lib/errors";
import type { Fix } from "@/lib/geo";
import type { RecordInput } from "@/modules/ds/records/records.schema";

/** A moment on site, with the phone's own clock: without a signal it reaches the portal much later. */
export type Moment = { fix: Fix | null; at: string };

/** A visit that waits on this phone: what was typed, and whether work was started and submitted. */
export type WaitingVisit = {
  /** The record's code, or for a new visit the id made on the phone. */
  visit: string;
  code: string | null;
  owner: string;
  customer: string;
  customerName: string;
  label: string;
  /** null once the portal has it: only photos or the submit are left. */
  data: RecordInput | null;
  begin: Moment | null;
  submit: Moment | null;
  at: number;
  error: string | null;
  fieldErrors?: FieldErrors;
};

/** A photo, video or PDF of a visit, kept until the portal has it. */
export type WaitingFile = {
  id: string;
  visit: string;
  owner: string;
  category: string;
  /** The labeled box it was taken for (visit-photos.ts); null for documents. */
  slot: string | null;
  name: string;
  blob: Blob;
  gps: { lat: number; lng: number } | null;
  at: number;
  error: string | null;
};

/** Where they are kept. The phone's database in the browser; plain memory in tests and where that is blocked. */
export interface VisitStore {
  visits(): Promise<WaitingVisit[]>;
  files(): Promise<WaitingFile[]>;
  putVisit(v: WaitingVisit): Promise<void>;
  putFile(f: WaitingFile): Promise<void>;
  dropVisit(visit: string): Promise<void>;
  dropFile(id: string): Promise<void>;
}

export function memoryStore(): VisitStore {
  const visits = new Map<string, WaitingVisit>();
  const files = new Map<string, WaitingFile>();
  return {
    visits: async () => [...visits.values()].sort((a, b) => a.at - b.at),
    files: async () => [...files.values()].sort((a, b) => a.at - b.at),
    putVisit: async (v) => void visits.set(v.visit, { ...v }),
    putFile: async (f) => void files.set(f.id, { ...f }),
    dropVisit: async (visit) => void visits.delete(visit),
    dropFile: async (id) => void files.delete(id),
  };
}

const done = <T>(req: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });

/** Resolves when the change is really on the phone's disk, so a full phone is reported and not taken as saved. */
const written = (tx: IDBTransaction) =>
  new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = tx.onabort = () => reject(tx.error ?? new Error("The phone did not keep it."));
  });

function openDb(): Promise<IDBDatabase> {
  const req = indexedDB.open("core9-visits", 1);
  req.onupgradeneeded = () => {
    req.result.createObjectStore("visits", { keyPath: "visit" });
    req.result.createObjectStore("files", { keyPath: "id" });
  };
  return done(req);
}

export async function phoneStore(): Promise<VisitStore> {
  if (typeof indexedDB === "undefined") return memoryStore();
  let db: IDBDatabase;
  try {
    db = await openDb();
  } catch {
    return memoryStore();
  }
  const all = <T extends { at: number }>(name: string) =>
    done(db.transaction(name).objectStore(name).getAll() as IDBRequest<T[]>).then((l) => l.sort((a, b) => a.at - b.at));
  const change = (name: string, run: (s: IDBObjectStore) => void) => {
    const tx = db.transaction(name, "readwrite");
    run(tx.objectStore(name));
    return written(tx);
  };
  return {
    visits: () => all<WaitingVisit>("visits"),
    files: () => all<WaitingFile>("files"),
    putVisit: (v) => change("visits", (s) => s.put(v)),
    putFile: (f) => change("files", (s) => s.put(f)),
    dropVisit: (visit) => change("visits", (s) => s.delete(visit)),
    dropFile: (id) => change("files", (s) => s.delete(id)),
  };
}
