import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { CloudOff, Info, Loader2, RefreshCw } from "lucide-react";
import { connection } from "../local/connection";
import {
  discardChange,
  dismissNotice,
  fixAndResend,
  listNotices,
  listOutbox,
  outboxStatus,
  retryFailed,
  type Editable,
  type Notice,
  type OutboxItem,
} from "../local/outbox";
import { loadSyncStatus, syncNow, syncStatus } from "../local/sync";
import { explain } from "../local/rejections";
import { Button, Modal, inputClass } from "../ui/kit";
import { useToast } from "../ui/toast";

/** "just now", "5 min ago", "3 h ago", "2 days ago". */
export function ago(then: number, now = Date.now()): string {
  const min = Math.floor(Math.max(0, now - then) / 60_000);
  if (min < 1) return "just now";
  if (min < 60) return `${min} min ago`;
  const h = Math.floor(min / 60);
  if (h < 24) return `${h} h ago`;
  const d = Math.floor(h / 24);
  return `${d} day${d === 1 ? "" : "s"} ago`;
}

const FOREGROUND_SYNC_MS = 5 * 60_000;
/** Opening the app again after this long syncs at once. */
const STALE_MS = 60_000;

/**
 * Keeps the phone data fresh while a technician is signed in: syncs when the app opens, every 5 minutes while it is
 * on screen, when the phone gets its signal back and when the app comes back to the front.
 */
function useAutoSync() {
  useEffect(() => {
    let alive = true;
    void loadSyncStatus().then(() => {
      if (alive) void syncNow();
    });
    const interval = setInterval(() => {
      if (document.visibilityState === "visible") void syncNow();
    }, FOREGROUND_SYNC_MS);
    const onOnline = () => void syncNow();
    // The server answered again after being unreachable: send the queue and sync without waiting for the timer.
    const stopWatching = connection.onBack(() => void syncNow());
    const onVisible = () => {
      const last = syncStatus.get().lastSyncedAt;
      if (document.visibilityState === "visible" && (!last || Date.now() - last > STALE_MS)) void syncNow();
    };
    window.addEventListener("online", onOnline);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      alive = false;
      stopWatching();
      clearInterval(interval);
      window.removeEventListener("online", onOnline);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);
}

/** A thin bar under the header: when the phone last synced, with a button to sync now. Hidden in the browser preview. */
export function SyncBar() {
  useAutoSync();
  const s = useSyncExternalStore(syncStatus.subscribe, syncStatus.get);
  const out = useSyncExternalStore(outboxStatus.subscribe, outboxStatus.get);
  const reachable = useSyncExternalStore(connection.subscribe, connection.get);
  const [reviewing, setReviewing] = useState(false);
  const toast = useToast();
  // When the server refuses a change, say so once and refresh from the server: the office has changed that job.
  const seenFailed = useRef(0);
  useEffect(() => {
    if (out.failed > seenFailed.current) {
      toast.error(
        `${out.failed - seenFailed.current} change${out.failed - seenFailed.current === 1 ? " was" : "s were"} not accepted by the server. Tap the red bar to see why.`,
      );
      void syncNow();
    }
    seenFailed.current = out.failed;
  }, [out.failed, toast]);
  // Re-draw every 30 seconds so "5 min ago" stays true.
  const [, tick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 30_000);
    return () => clearInterval(t);
  }, []);
  if (!s.available) return null;

  const waiting = out.pending + out.failed;
  const showList = waiting > 0 || out.notices > 0;

  return (
    <>
    {!reachable && (
      <div role="status" className="flex items-center gap-2 bg-slate-800 px-4 py-2 text-xs font-medium text-white">
        <CloudOff className="size-4 shrink-0" />
        <span>You are offline. Everything you do is saved on this phone and sent when the signal returns.</span>
      </div>
    )}
    {out.notices > 0 && waiting === 0 && (
      <button
        type="button"
        onClick={() => setReviewing(true)}
        className="flex w-full items-center gap-2 border-b bg-sky-500/10 px-4 py-1.5 text-left text-xs font-medium text-sky-700"
      >
        <Info className="size-3.5 shrink-0" />
        <span className="min-w-0 flex-1">
          {out.notices} record{out.notices === 1 ? " was" : "s were"} already on the server. Tap to see.
        </span>
      </button>
    )}
    {waiting > 0 && (
      <button
        type="button"
        onClick={() => setReviewing(true)}
        className={`flex w-full items-center gap-2 border-b px-4 py-1.5 text-left text-xs font-medium ${
          out.failed > 0 ? "bg-red-500/10 text-red-600" : "bg-amber-500/10 text-amber-700"
        }`}
      >
        {out.sending ? <Loader2 className="size-3.5 shrink-0 animate-spin" /> : <CloudOff className="size-3.5 shrink-0" />}
        <span className="min-w-0 flex-1">
          {out.failed > 0
            ? `${out.failed} change${out.failed === 1 ? "" : "s"} could not be sent. Tap to review.`
            : `${out.pending} change${out.pending === 1 ? "" : "s"} saved on this phone, waiting to be sent.`}
        </span>
      </button>
    )}
    <div className="bg-muted/50 text-muted-foreground flex items-center gap-2 border-b px-4 py-1.5 text-xs">
      {s.offline ? <CloudOff className="size-3.5 shrink-0" /> : null}
      <span className="min-w-0 flex-1 truncate" role="status">
        {s.syncing
          ? "Syncing…"
          : s.error && s.lastSyncedAt
            ? `${s.error} Last synced ${ago(s.lastSyncedAt)}.`
            : s.error
              ? s.error
              : s.lastSyncedAt
                ? `Last synced ${ago(s.lastSyncedAt)}`
                : "Not synced yet"}
      </span>
      <button
        type="button"
        onClick={() => void syncNow()}
        disabled={s.syncing}
        aria-label="Sync now"
        className="flex items-center gap-1 rounded-md px-2 py-1 font-medium active:bg-black/10 disabled:opacity-60"
      >
        {s.syncing ? <Loader2 className="size-3.5 animate-spin" /> : <RefreshCw className="size-3.5" />} Sync
      </button>
    </div>
    <OutboxReview open={reviewing && showList} onClose={() => setReviewing(false)} />
    </>
  );
}

/** Short text for the photos and videos that wait for a record: "3 photos/videos wait for it". */
const childrenText = (n: number) => `${n} photo${n === 1 ? "" : "s"}/video${n === 1 ? "" : "s"} and changes wait for it`;

/**
 * The changes that are waiting or were refused, with what the server said and a way to try again, fix or give up.
 * The photos of a record are shown with it, not one by one: they go when the record goes.
 */
function OutboxReview({ open, onClose }: { open: boolean; onClose: () => void }) {
  const toast = useToast();
  const out = useSyncExternalStore(outboxStatus.subscribe, outboxStatus.get);
  const [items, setItems] = useState<OutboxItem[]>([]);
  const [notices, setNotices] = useState<Notice[]>([]);
  const [fixing, setFixing] = useState<OutboxItem | null>(null);
  useEffect(() => {
    if (!open) return;
    void listOutbox().then(setItems);
    void listNotices().then(setNotices);
  }, [open, out.pending, out.failed, out.notices]);
  useEffect(() => {
    if (open && out.pending + out.failed + out.notices === 0) onClose();
  }, [open, out.pending, out.failed, out.notices, onClose]);

  const present = new Set(items.map((i) => i.seq));
  const top = items.filter((i) => i.parentSeq === null || !present.has(i.parentSeq));
  const childCount = (seq: number) => {
    let n = 0;
    const walk = (p: number) =>
      items.forEach((c) => {
        if (c.parentSeq === p) {
          n++;
          walk(c.seq);
        }
      });
    walk(seq);
    return n;
  };

  return (
    <Modal
      open={open}
      title="Changes on this phone"
      description="These were made without a signal or could not be sent yet."
      onClose={onClose}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            Close
          </Button>
          {out.pending + out.failed > 0 && (
            <Button onClick={() => void retryFailed().then(() => syncNow())} busy={out.sending}>
              Send now
            </Button>
          )}
        </>
      }
    >
      <ul className="max-h-80 space-y-2 overflow-y-auto text-sm">
        {notices.map((n) => (
          <li key={`n${n.id}`} className="rounded-md border border-sky-500/40 bg-sky-500/5 p-2">
            <p className="font-medium">{n.title}</p>
            <p className="text-muted-foreground text-xs">{n.text}</p>
            <button type="button" className="mt-1.5 text-xs font-medium underline" onClick={() => void dismissNotice(n.id)}>
              OK
            </button>
          </li>
        ))}
        {top.map((i) => {
          const why = i.status === "failed" ? explain(i.errorCode, i.error) : null;
          const kids = childCount(i.seq);
          const canFix = !!i.editable && i.status === "failed";
          return (
            <li key={i.seq} className={`rounded-md border p-2 ${why ? "border-red-500/40" : ""}`}>
              <p className="font-medium">{i.label}</p>
              {why ? (
                <>
                  <p className="text-destructive text-xs font-medium">{why.title}</p>
                  <p className="text-muted-foreground text-xs">{why.advice}</p>
                </>
              ) : (
                <p className="text-muted-foreground text-xs">{i.error ?? "Waiting to be sent"}</p>
              )}
              {kids > 0 && <p className="text-muted-foreground mt-1 text-xs">{childrenText(kids)}.</p>}
              {i.detail && (
                <p className="bg-muted mt-1 rounded p-1.5 text-xs break-words whitespace-pre-wrap">
                  {i.detail.kind === "note" ? `Your note: ${i.detail.text}` : `File kept on the phone: ${i.detail.text}`}
                </p>
              )}
              <div className="mt-1.5 flex flex-wrap gap-3 text-xs">
                {canFix && (
                  <button type="button" className="font-medium underline" onClick={() => setFixing(i)}>
                    Fix and send
                  </button>
                )}
                {why?.canRetry && (
                  <button type="button" className="font-medium underline" onClick={() => void retryFailed(i.seq)}>
                    Try again
                  </button>
                )}
                {i.detail?.kind === "note" && (
                  <button
                    type="button"
                    className="font-medium underline"
                    onClick={() => void navigator.clipboard?.writeText(i.detail!.text).then(() => toast.success("Note copied."))}
                  >
                    Copy my note
                  </button>
                )}
                <button
                  type="button"
                  className="text-muted-foreground underline"
                  onClick={() => {
                    const what = kids > 0 ? `This deletes the record and its ${kids} photos/videos from the phone.` : "This deletes the change and what it holds from the phone.";
                    if ((!i.detail && kids === 0) || window.confirm(`${what} Continue?`)) void discardChange(i.seq);
                  }}
                >
                  {i.status === "failed" ? "Delete this change" : "Delete before sending"}
                </button>
              </div>
            </li>
          );
        })}
      </ul>
      {fixing && <FixDialog item={fixing} onClose={() => setFixing(null)} />}
    </Modal>
  );
}

/** Corrects the vehicle number, Device ID, SIM or IMEI of a refused installation and sends it again with its photos. */
function FixDialog({ item, onClose }: { item: OutboxItem; onClose: () => void }) {
  const toast = useToast();
  const [values, setValues] = useState<Editable>(item.editable!);
  const [busy, setBusy] = useState(false);
  const fields: { key: keyof Editable; label: string }[] = [
    { key: "vehicleNo", label: "Vehicle No." },
    { key: "deviceId", label: "Device ID" },
    { key: "simNo", label: "SIM No." },
    { key: "imei", label: "IMEI" },
  ];
  async function save() {
    setBusy(true);
    try {
      await fixAndResend(item.seq, values);
      toast.success("Corrected. It is sent again with its photos.");
      onClose();
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="mt-3 space-y-2 rounded-md border p-2">
      <p className="text-sm font-medium">Fix {item.label}</p>
      {item.error && <p className="text-muted-foreground text-xs">{item.error}</p>}
      {fields.map((f) => (
        <label key={f.key} className="block text-xs">
          <span className="text-muted-foreground">{f.label}</span>
          <input
            className={`${inputClass} mt-0.5`}
            value={values[f.key]}
            onChange={(e) => setValues((v) => ({ ...v, [f.key]: e.target.value }))}
          />
        </label>
      ))}
      <div className="flex gap-2">
        <Button variant="outline" onClick={onClose}>
          Cancel
        </Button>
        <Button busy={busy} onClick={() => void save()}>
          Save and send
        </Button>
      </div>
    </div>
  );
}
