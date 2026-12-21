import { ApiError, request } from "../api/http";
import { getDb, isLocalDbAvailable } from "./db";
import { fileStore } from "./fileStore";
import { flushGps } from "./gps";

/**
 * The outbox: every change a technician makes is first saved on the phone, then sent to the server in the order it was
 * made. With a signal it goes out at once; without one it waits and is sent when the signal returns.
 *
 * - Every change has an Idempotency-Key. The same key is used for every attempt, so when an answer gets lost on the
 *   way the server recognises the repeat and does not apply the change twice.
 * - A change the server refuses (job no longer yours, status already changed, invalid data) is marked `failed` and
 *   stays visible, instead of blocking the changes behind it forever. A missing signal or a server error is not a
 *   refusal: the change stays `pending` and is tried again.
 * - A record created on the phone has a temporary id (`local-...`). Once the server has saved it, `id_map` says which
 *   real id it got, and later changes that mention the temporary id are rewritten before they are sent.
 */

export type OutboxItem = {
  seq: number;
  label: string;
  status: "pending" | "failed";
  error: string | null;
  /** The server's reason code when it refused the change (JOB_CANCELLED, ...). */
  errorCode: string | null;
  /** What the change holds that the technician may want to keep: the text of a note, or the name of a photo. */
  detail: { kind: "note" | "file"; text: string } | null;
  attempts: number;
  createdAt: number;
  /** The waiting or refused change that creates the record this change belongs to (a photo of a new record). */
  parentSeq: number | null;
  /** For a saved installation: the values the technician can correct here before sending it again. */
  editable: Editable | null;
};

/** The values of a waiting installation that "Fix and send" can change. */
export type Editable = { vehicleNo: string; deviceId: string; simNo: string; imei: string };

/** Something the technician should know about a change that went away by itself. */
export type Notice = { id: number; title: string; text: string; createdAt: number };

type Row = {
  seq: number;
  key: string;
  method: string;
  path: string;
  body: string | null;
  label: string;
  local_id: string | null;
  status: "pending" | "failed";
  error: string | null;
  attempts: number;
  created_at: number;
  error_code: string | null;
  file_name: string | null;
  file_type: string | null;
  file_fields: string | null;
};

export const LOCAL_ID_PREFIX = "local-";
const LOCAL_ID = /local-[0-9a-zA-Z-]{8,}/g;

export const newKey = () =>
  typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`;
export const newLocalId = () => `${LOCAL_ID_PREFIX}${newKey()}`;
export const isLocalId = (id: string) => id.startsWith(LOCAL_ID_PREFIX);

// ---- What the screens show: how many changes wait, and whether the last attempt is running ----

export type OutboxStatus = { pending: number; failed: number; sending: boolean; notices: number };
let status: OutboxStatus = { pending: 0, failed: 0, sending: false, notices: 0 };
const listeners = new Set<() => void>();
const setStatus = (patch: Partial<OutboxStatus>) => {
  status = { ...status, ...patch };
  listeners.forEach((fn) => fn());
};
export const outboxStatus = {
  get: () => status,
  subscribe: (fn: () => void) => {
    listeners.add(fn);
    return () => {
      listeners.delete(fn);
    };
  },
};

/** Counts what is in the outbox (call when the app opens and after every change to the queue). */
export async function refreshOutboxStatus(): Promise<void> {
  const db = await getDb();
  if (!db) return setStatus({ pending: 0, failed: 0, notices: 0 });
  const rows = await db.all<{ status: string; n: number }>("SELECT status, COUNT(*) AS n FROM outbox GROUP BY status");
  const notices = await db.all<{ n: number }>("SELECT COUNT(*) AS n FROM notices").catch(() => [{ n: 0 }]);
  setStatus({
    pending: rows.find((r) => r.status === "pending")?.n ?? 0,
    failed: rows.find((r) => r.status === "failed")?.n ?? 0,
    notices: notices[0]?.n ?? 0,
  });
}

/** True when a change made now would wait on the phone instead of reaching the server at once. */
export function willQueue(): boolean {
  return isLocalDbAvailable() && (status.pending > 0 || sending || offline());
}

export async function listOutbox(): Promise<OutboxItem[]> {
  const db = await getDb();
  if (!db) return [];
  const rows = await db.all<Row>("SELECT * FROM outbox ORDER BY seq");
  const creators = rows.filter((r) => r.local_id && !r.file_name);
  return rows.map((r) => ({
    seq: r.seq,
    label: r.label,
    status: r.status,
    error: r.error,
    errorCode: r.error_code,
    detail: detailOf(r),
    attempts: r.attempts,
    createdAt: r.created_at,
    parentSeq: creators.find((c) => c.seq !== r.seq && mentions(r, c.local_id!))?.seq ?? null,
    editable: editableOf(r),
  }));
}

/** Whether a change refers to a record by this temporary id (a photo of it, or finishing it). */
const mentions = (r: Pick<Row, "path" | "body">, localId: string) => r.path.includes(localId) || (r.body ?? "").includes(localId);

/** The installation calls whose body holds the vehicle, Device ID, SIM and IMEI. */
const INSTALLATION_SAVE = /^\/field\/installations(\/hold|\/[^/]+\/hold|\/[^/]+\/complete)?$/;

function editableOf(r: Row): Editable | null {
  if (r.file_name || !r.body || !INSTALLATION_SAVE.test(r.path)) return null;
  try {
    const b = JSON.parse(r.body) as Record<string, unknown>;
    const s = (k: string) => (typeof b[k] === "string" ? (b[k] as string) : "");
    return { vehicleNo: s("vehicleNo"), deviceId: s("deviceId"), simNo: s("simNo"), imei: s("imei") };
  } catch {
    return null;
  }
}

/** A saved installation waiting on the phone (or refused), as `findLocalClash` compares it. */
export type QueuedInstallation = Editable & { localId: string | null; path: string; kind: string; installDate: string };

/** The installations saved on the phone that the server has not accepted yet, oldest first. */
export async function queuedInstallations(): Promise<QueuedInstallation[]> {
  const db = await getDb();
  if (!db) return [];
  const rows = await db.all<Row>("SELECT * FROM outbox WHERE file_name IS NULL ORDER BY seq");
  const out: QueuedInstallation[] = [];
  for (const r of rows) {
    const e = editableOf(r);
    if (!e) continue;
    let kind = "INSTALLATION";
    let installDate = "";
    try {
      const b = JSON.parse(r.body ?? "{}") as { kind?: unknown; installDate?: unknown };
      if (typeof b.kind === "string") kind = b.kind;
      if (typeof b.installDate === "string") installDate = b.installDate;
    } catch {
      /* not JSON */
    }
    out.push({ ...e, localId: r.local_id, path: r.path, kind, installDate });
  }
  return out;
}

/**
 * The change itself and every waiting change that belongs to the record it creates (its photos, its video, finishing
 * it), and theirs in turn. Used when such a record goes: nothing that belongs to it is left behind.
 */
async function withDependents(db: NonNullable<Awaited<ReturnType<typeof getDb>>>, row: Row): Promise<Row[]> {
  const all = await db.all<Row>("SELECT * FROM outbox ORDER BY seq");
  const picked = new Map<number, Row>([[row.seq, row]]);
  const ids = row.local_id ? [row.local_id] : [];
  while (ids.length) {
    const id = ids.pop()!;
    for (const r of all) {
      if (picked.has(r.seq) || !mentions(r, id)) continue;
      picked.set(r.seq, r);
      if (r.local_id) ids.push(r.local_id);
    }
  }
  return [...picked.values()];
}

/** Removes changes, their stored files and the phone's temporary copies of the records they created. */
async function dropRows(db: NonNullable<Awaited<ReturnType<typeof getDb>>>, rows: Row[]) {
  for (const r of rows) if (r.file_name && r.local_id) await fileStore.remove(r.local_id);
  await db.batch(
    rows.flatMap((r) => [
      { sql: "DELETE FROM outbox WHERE seq = ?", params: [r.seq] },
      ...(r.local_id && !r.file_name
        ? [
            { sql: "DELETE FROM installations WHERE id = ?", params: [r.local_id] },
            { sql: "DELETE FROM installation_details WHERE id = ?", params: [r.local_id] },
          ]
        : []),
    ]),
  );
}

export async function listNotices(): Promise<Notice[]> {
  const db = await getDb();
  if (!db) return [];
  const rows = await db.all<{ id: number; title: string; text: string; created_at: number }>("SELECT * FROM notices ORDER BY id");
  return rows.map((r) => ({ id: r.id, title: r.title, text: r.text, createdAt: r.created_at }));
}

export async function dismissNotice(id: number): Promise<void> {
  const db = await getDb();
  await db?.batch([{ sql: "DELETE FROM notices WHERE id = ?", params: [id] }]);
  await refreshOutboxStatus();
}

function detailOf(r: Row): OutboxItem["detail"] {
  if (r.file_name) return { kind: "file", text: r.file_name };
  if (r.path.endsWith("/notes") && r.body) {
    try {
      const text = (JSON.parse(r.body) as { text?: unknown }).text;
      if (typeof text === "string") return { kind: "note", text };
    } catch {
      /* not a note */
    }
  }
  return null;
}

/** The real id of a record that was created on the phone (or the same id when it is not a temporary one). */
export async function resolveId(id: string): Promise<string> {
  if (!isLocalId(id)) return id;
  const db = await getDb();
  const row = db ? (await db.all<{ server_id: string }>("SELECT server_id FROM id_map WHERE local_id = ?", [id]))[0] : null;
  return row?.server_id ?? id;
}

// ---- Putting a change in the queue ----

export type Change = {
  method: "POST" | "PUT" | "PATCH" | "DELETE";
  /** Relative to /api/v1, as for `request`. May contain a temporary id. */
  path: string;
  body?: unknown;
  /** Shown to the technician when the change is waiting or was refused, e.g. "Start job WO-1024". */
  label: string;
  /** For a change that creates a record on the phone: its temporary id. */
  localId?: string;
  /** Shows the change on the phone straight away (the saved copy of the job or record). */
  optimistic?: () => Promise<void>;
  /**
   * A photo or video to upload (sent as multipart, `body` is not used). Needs `localId`: the file is kept on the
   * phone under it until the server has it, and the screens show it from there in the meantime.
   */
  file?: { blob: Blob; name: string; fields: Record<string, string> };
};

function formOf(file: NonNullable<Change["file"]>) {
  const form = new FormData();
  form.set("file", file.blob, file.name);
  for (const [k, v] of Object.entries(file.fields)) form.set(k, v);
  return form;
}

export type WriteResult<T> = { queued: false; data: T } | { queued: true; data?: undefined };

/** The server was not reached and may or may not have seen the call: worth sending again with the same key. */
const isRetryable = (e: unknown) =>
  e instanceof ApiError && (e.status === 0 || e.status >= 500 || e.status === 429 || e.status === 408);

const offline = () => typeof navigator !== "undefined" && navigator.onLine === false;

let sending = false;
let running: Promise<FlushResult> | null = null;

/** How long a change made with a signal waits for the server before it is queued instead. */
export const DIRECT_TIMEOUT_MS = 10_000;

/**
 * Makes one change. With a phone database (technicians in the app) the change is queued whenever it cannot be sent
 * right now: there is no signal, or earlier changes are still waiting (order must be kept). Otherwise it is sent
 * straight away and a refusal by the server reaches the screen as an error, as before.
 */
export async function write<T>(change: Change): Promise<WriteResult<T>> {
  const db = isLocalDbAvailable() ? await getDb() : null;
  const key = newKey();
  // A change without a file waits only a few seconds for the server: on a weak signal it is queued and sent later
  // (same key, so it is still applied once). Uploads get the long wait.
  const opts = change.file
    ? { form: formOf(change.file), idempotencyKey: key }
    : { body: change.body, idempotencyKey: key, timeoutMs: DIRECT_TIMEOUT_MS };
  if (!db) return { queued: false, data: await request<T>(change.method, change.path, { ...opts, timeoutMs: undefined }) };

  if (status.pending === 0 && !sending && !offline()) {
    try {
      return { queued: false, data: await request<T>(change.method, change.path, opts) };
    } catch (e) {
      if (!isRetryable(e)) throw e;
    }
  }

  if (change.file) {
    if (!change.localId) throw new Error("A file change needs a temporary id.");
    // The file goes to the phone's storage first: if that fails, nothing is queued and the screen shows the error.
    try {
      await fileStore.save(change.localId, change.file.blob);
    } catch {
      throw new Error("The photo could not be saved on the phone. It may be almost out of storage: free some space and try again.");
    }
  }
  await db.batch([
    {
      sql: "INSERT INTO outbox (key, method, path, body, label, local_id, status, attempts, created_at, file_name, file_type, file_fields) VALUES (?, ?, ?, ?, ?, ?, 'pending', 0, ?, ?, ?, ?)",
      params: [
        key,
        change.method,
        change.path,
        change.body === undefined ? null : JSON.stringify(change.body),
        change.label,
        change.localId ?? null,
        Date.now(),
        change.file?.name ?? null,
        change.file?.blob.type ?? null,
        change.file ? JSON.stringify(change.file.fields) : null,
      ],
    },
  ]);
  try {
    await change.optimistic?.();
  } catch (e) {
    console.error("Could not show the queued change on the phone", e);
  }
  await refreshOutboxStatus();
  if (!offline()) await flushOutbox();
  return { queued: true };
}

// ---- Sending the queue ----

export type FlushResult = {
  /** Changes that reached the server in this run. */
  sent: number;
  /** True when the run stopped because the server could not be reached (the rest stays pending). */
  stopped: boolean;
};

/** Replaces temporary ids by the real ones. Returns null when one of them never got a real id. */
async function withRealIds(row: Row): Promise<{ path: string; body: unknown } | null> {
  const db = await getDb();
  const text = `${row.path}\n${row.body ?? ""}`;
  const found = new Set(text.match(LOCAL_ID) ?? []);
  let path = row.path;
  let body = row.body;
  for (const id of found) {
    // The temporary id of the record this very change creates is not an id to replace.
    if (id === row.local_id) continue;
    const m = db ? (await db.all<{ server_id: string }>("SELECT server_id FROM id_map WHERE local_id = ?", [id]))[0] : null;
    if (!m) return null;
    path = path.split(id).join(m.server_id);
    if (body) body = body.split(id).join(m.server_id);
  }
  return { path, body: body ? JSON.parse(body) : undefined };
}

/** Sends the waiting changes, oldest first. Never throws; a run that is already going is joined. */
export function flushOutbox(): Promise<FlushResult> {
  if (!isLocalDbAvailable()) return Promise.resolve({ sent: 0, stopped: false });
  running ??= (async () => {
    sending = true;
    setStatus({ sending: true });
    let sent = 0;
    let stopped = false;
    try {
      const db = await getDb();
      if (!db) return { sent, stopped };
      for (;;) {
        const row = (await db.all<Row>("SELECT * FROM outbox WHERE status = 'pending' ORDER BY seq LIMIT 1"))[0];
        if (!row) break;
        const ready = await withRealIds(row);
        if (!ready) {
          await db.batch([
            {
              sql: "UPDATE outbox SET status = 'failed', error = ?, error_code = 'DEPENDS_ON_FAILED' WHERE seq = ?",
              params: ["It depends on an earlier change that was not saved.", row.seq],
            },
          ]);
          continue;
        }
        let form: FormData | undefined;
        if (row.file_name && row.local_id) {
          const blob = await fileStore.read(row.local_id);
          if (!blob) {
            await db.batch([
              {
                sql: "UPDATE outbox SET status = 'failed', error = ?, error_code = 'FILE_MISSING' WHERE seq = ?",
                params: ["The photo or video is no longer on the phone.", row.seq],
              },
            ]);
            continue;
          }
          form = formOf({ blob, name: row.file_name, fields: JSON.parse(row.file_fields ?? "{}") as Record<string, string> });
        }
        try {
          const data = await request<unknown>(row.method as Change["method"], ready.path, {
            body: form ? undefined : ready.body,
            form,
            idempotencyKey: row.key,
          });
          const created = row.local_id && data && typeof data === "object" ? (data as { id?: unknown }).id : null;
          await db.batch([
            ...(row.local_id && typeof created === "string"
              ? [{ sql: "INSERT OR REPLACE INTO id_map (local_id, server_id) VALUES (?, ?)", params: [row.local_id, created] }]
              : []),
            // The temporary copy of a record created on the phone goes; the real one comes with the next sync.
            ...(row.local_id
              ? [
                  { sql: "DELETE FROM installations WHERE id = ?", params: [row.local_id] },
                  { sql: "DELETE FROM installation_details WHERE id = ?", params: [row.local_id] },
                ]
              : []),
            { sql: "DELETE FROM outbox WHERE seq = ?", params: [row.seq] },
          ]);
          if (row.file_name && row.local_id) await fileStore.remove(row.local_id);
          sent++;
        } catch (e) {
          const message = e instanceof Error ? e.message : "The change could not be sent.";
          // The same vehicle was already saved on the server (by someone else, or by this phone in another entry):
          // this copy and its photos go, and the technician is told who saved it. Nothing is left stuck.
          if (e instanceof ApiError && e.code === "ALREADY_RECORDED" && row.local_id && !row.file_name) {
            const gone = await withDependents(db, row);
            await dropRows(db, gone);
            const files = gone.filter((r) => r.file_name).length;
            await db.batch([
              {
                sql: "INSERT INTO notices (title, text, created_at) VALUES (?, ?, ?)",
                params: [
                  `${row.label}: already on the server`,
                  `${message} Your copy${files ? ` and its ${files} photo${files === 1 ? "" : "s"}/video` : ""} was removed from this phone.`,
                  Date.now(),
                ],
              },
            ]);
            continue;
          }
          if (isRetryable(e) || (e instanceof ApiError && e.status === 401)) {
            await db.batch([
              { sql: "UPDATE outbox SET attempts = attempts + 1, error = ? WHERE seq = ?", params: [message, row.seq] },
            ]);
            stopped = true;
            break;
          }
          await db.batch([
            {
              sql: "UPDATE outbox SET status = 'failed', error = ?, error_code = ?, attempts = attempts + 1 WHERE seq = ?",
              params: [message, e instanceof ApiError ? e.code : null, row.seq],
            },
          ]);
        }
      }
      // GPS readings taken without a signal go out once the queue got through.
      if (!stopped) await flushGps();
      return { sent, stopped };
    } catch (e) {
      console.error("Outbox error", e);
      return { sent, stopped: true };
    } finally {
      sending = false;
      running = null;
      setStatus({ sending: false });
      await refreshOutboxStatus().catch(() => undefined);
    }
  })();
  return running;
}

/**
 * Puts every refused change back in the queue to be sent again, or just one of them (`seq`) together with the
 * changes that were waiting for it (the photos of a record that was refused).
 */
export async function retryFailed(seq?: number): Promise<void> {
  const db = await getDb();
  if (!db) return;
  if (seq === undefined) {
    await db.batch([{ sql: "UPDATE outbox SET status = 'pending', error = NULL, error_code = NULL WHERE status = 'failed'" }]);
  } else {
    const row = (await db.all<Row>("SELECT * FROM outbox WHERE seq = ?", [seq]))[0];
    const rows = row ? await withDependents(db, row) : [];
    await db.batch(
      rows
        .filter((r) => r.seq === seq || r.error_code === "DEPENDS_ON_FAILED")
        .map((r) => ({
          sql: "UPDATE outbox SET status = 'pending', error = NULL, error_code = NULL WHERE seq = ? AND status = 'failed'",
          params: [r.seq],
        })),
    );
  }
  await refreshOutboxStatus();
  await flushOutbox();
}

/**
 * Corrects a waiting or refused installation (a wrong Device ID, SIM, IMEI or vehicle number) and sends it again with
 * its photos. Only the fields given change. A new key is used: the corrected call is a different call.
 */
export async function fixAndResend(seq: number, patch: Partial<Editable>): Promise<void> {
  const db = await getDb();
  if (!db) return;
  const row = (await db.all<Row>("SELECT * FROM outbox WHERE seq = ?", [seq]))[0];
  if (!row?.body || !editableOf(row)) return;
  const body = JSON.parse(row.body) as Record<string, unknown>;
  const clean: Partial<Editable> = {};
  for (const [k, v] of Object.entries(patch) as [keyof Editable, unknown][]) {
    if (typeof v === "string") clean[k] = k === "vehicleNo" ? v.trim().toUpperCase() : v.trim();
  }
  Object.assign(body, clean);
  // The phone's own copy of the record shows the corrected values until the server's copy replaces it.
  const copyId = row.local_id ?? row.path.split("/")[3];
  const copies = copyId
    ? [
        ...(await db.all<{ data: string }>("SELECT data FROM installations WHERE id = ?", [copyId])).map((c) => ({
          sql: "UPDATE installations SET data = ? WHERE id = ?",
          params: [JSON.stringify({ ...(JSON.parse(c.data) as object), ...clean }), copyId],
        })),
        ...(await db.all<{ data: string }>("SELECT data FROM installation_details WHERE id = ?", [copyId])).map((c) => ({
          sql: "UPDATE installation_details SET data = ? WHERE id = ?",
          params: [JSON.stringify({ ...(JSON.parse(c.data) as object), ...clean }), copyId],
        })),
      ]
    : [];
  await db.batch([
    ...copies,
    {
      sql: "UPDATE outbox SET body = ?, key = ?, status = 'pending', error = NULL, error_code = NULL WHERE seq = ?",
      params: [JSON.stringify(body), newKey(), seq],
    },
  ]);
  await retryFailed(seq);
}

/**
 * Drops one waiting or refused change (the technician chose to give it up). A change that creates a record takes
 * everything that belongs to that record with it (its photos and video), so nothing is left that can never be sent.
 */
export async function discardChange(seq: number): Promise<void> {
  const db = await getDb();
  const row = db ? (await db.all<Row>("SELECT * FROM outbox WHERE seq = ?", [seq]))[0] : null;
  if (db && row) await dropRows(db, row.local_id && !row.file_name ? await withDependents(db, row) : [row]);
  await refreshOutboxStatus();
}

/**
 * Deletes stored photo and video files that no queued change refers to any more (left behind by a crash or an
 * interrupted delete), so they never fill the phone. Files of queued uploads are never touched.
 */
export async function sweepOrphanFiles(): Promise<number> {
  const db = await getDb();
  if (!db || sending) return 0;
  const wanted = new Set(
    (await db.all<{ local_id: string }>("SELECT local_id FROM outbox WHERE file_name IS NOT NULL AND local_id IS NOT NULL")).map(
      (r) => r.local_id,
    ),
  );
  let removed = 0;
  for (const name of await fileStore.names()) {
    if (wanted.has(name)) continue;
    await fileStore.remove(name);
    removed++;
  }
  return removed;
}

/**
 * Takes back a photo or video that is still waiting to be uploaded (the technician removed it again).
 * Returns false when it is not in the queue any more (it was uploaded: then it has a real id to delete).
 */
export async function cancelQueuedFile(localId: string): Promise<boolean> {
  const db = await getDb();
  if (!db) return false;
  const row = (await db.all<Row>("SELECT * FROM outbox WHERE local_id = ? AND file_name IS NOT NULL", [localId]))[0];
  if (!row) return false;
  await db.batch([{ sql: "DELETE FROM outbox WHERE seq = ?", params: [row.seq] }]);
  await fileStore.remove(localId);
  await refreshOutboxStatus();
  return true;
}
