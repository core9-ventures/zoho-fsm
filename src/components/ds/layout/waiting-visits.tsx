"use client";

import { AlertTriangle, ChevronDown, CloudOff, Loader2, Send, UploadCloud } from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { reopenVisit, visitOutbox } from "@/lib/ds/visit-client";
import type { WaitingFile, WaitingVisit } from "@/lib/ds/visit-store";

const TRY_EVERY_MS = 20_000;
const count = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

/** Whether the browser says there is a signal. */
export function useOnline() {
  const [online, setOnline] = useState(true);
  useEffect(() => {
    const set = () => setOnline(navigator.onLine);
    set();
    window.addEventListener("online", set);
    window.addEventListener("offline", set);
    return () => {
      window.removeEventListener("online", set);
      window.removeEventListener("offline", set);
    };
  }, []);
  return online;
}

/**
 * The bar under the menu, as in the technician app: dark without a signal, amber while visits wait on this phone, red
 * when the portal refused one. It also does the sending: when the signal is back, and every 20 seconds while something waits.
 */
export function WaitingVisits({ owner, customer, field }: { owner: string; customer: string; field: boolean }) {
  const router = useRouter();
  const online = useOnline();
  const [visits, setVisits] = useState<WaitingVisit[]>([]);
  const [files, setFiles] = useState<WaitingFile[]>([]);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  const read = useCallback(async () => {
    const l = await visitOutbox.list(owner);
    setVisits(l.visits);
    setFiles(l.files);
  }, [owner]);
  const send = useCallback(() => visitOutbox.sendAll(owner, customer), [owner, customer]);

  useEffect(() => {
    void read();
    void visitOutbox.sweep().catch(() => undefined);
    const offChange = visitOutbox.subscribe(() => void read());
    const offSent = visitOutbox.onSent(() => router.refresh());
    return () => {
      offChange();
      offSent();
    };
  }, [read, router]);

  const ready = visits.some((v) => !v.error && v.customer === customer);
  useEffect(() => {
    if (!online || !ready) return;
    void send();
    const t = setInterval(() => void send(), TRY_EVERY_MS);
    return () => clearInterval(t);
  }, [online, ready, send]);

  if (!visits.length) {
    if (online || !field) return null;
    return (
      <p className="flex shrink-0 items-center gap-2 bg-neutral-800 px-4 py-2 text-sm text-white">
        <CloudOff className="size-4 shrink-0" /> You are offline. Everything you enter is saved on this phone.
      </p>
    );
  }

  const refused = visits.filter((v) => v.error);
  const waiting = visits.length - refused.length;
  const pictures = files.filter((f) => visits.some((v) => v.visit === f.visit)).length;
  const tone = refused.length ? "bg-red-600 text-white" : online ? "bg-amber-400 text-black" : "bg-neutral-800 text-white";
  const Icon = refused.length ? AlertTriangle : online ? UploadCloud : CloudOff;

  const fix = async (v: WaitingVisit) => {
    const page = await reopenVisit(v);
    setOpen(false);
    router.push(page);
  };

  return (
    <div className="shrink-0">
      <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} className={`flex w-full items-center gap-2 px-4 py-2 text-left text-sm ${tone}`}>
        <Icon className="size-4 shrink-0" />
        <span className="min-w-0 flex-1">
          {[
            refused.length > 0 && `${count(refused.length, "visit")} could not be sent`,
            waiting > 0 && `${count(waiting, "visit")}${pictures ? ` and ${pictures} ${pictures === 1 ? "photo or video" : "photos and videos"}` : ""} saved on this phone${online ? "" : ", sent when the signal is back"}`,
          ]
            .filter(Boolean)
            .join(". ")}
        </span>
        <ChevronDown className={`size-4 shrink-0 transition ${open ? "rotate-180" : ""}`} />
      </button>
      {open && (
        <div className="bg-background max-h-72 space-y-2 overflow-y-auto border-b p-3">
          {visits.map((v) => {
            const n = files.filter((f) => f.visit === v.visit).length;
            return (
              <div key={v.visit} className="flex flex-wrap items-center gap-2 rounded-md border p-2 text-sm">
                <div className="min-w-0 flex-1">
                  <p className="font-medium">{v.label}</p>
                  <p className={v.error ? "text-destructive text-xs" : "text-muted-foreground text-xs"}>
                    {v.error ??
                      [
                        v.submit ? "Submitted on this phone" : v.begin ? "Work started" : "Saved on this phone",
                        n > 0 && `${n} ${n === 1 ? "file" : "files"} waiting`,
                        v.customer !== customer && `open ${v.customerName} at the top to send it`,
                      ]
                        .filter(Boolean)
                        .join(", ")}
                  </p>
                </div>
                {v.error && v.customer === customer && (
                  <Button size="sm" onClick={() => void fix(v)}>
                    Correct it
                  </Button>
                )}
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    if (!window.confirm(`Delete ${v.label} from this phone? What was not sent is lost.`)) return;
                    void visitOutbox.drop(v.visit, true);
                  }}
                >
                  Delete
                </Button>
              </div>
            );
          })}
          {ready && (
            <Button
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                await send();
                setBusy(false);
                if ((await visitOutbox.list(owner)).visits.some((v) => !v.error && v.customer === customer))
                  toast.message("No connection yet. It stays on this phone.");
              }}
            >
              {busy ? <Loader2 className="animate-spin" /> : <Send />} Send now
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
