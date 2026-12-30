"use client";

import { FolderUp } from "lucide-react";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { planOldPicturesAction } from "@/modules/ds/pictures/pictures.actions";
import { MAX_OLD_PICTURES } from "@/modules/ds/pictures/old-pictures.rules";
import type { OldPicturePlan } from "@/modules/ds/pictures/old-pictures.service";

type Row = OldPicturePlan["rows"][number] & { file: File; path: string };
/** Names are asked in parts: one request to the server is limited in size. */
const PART = 1000;
const AT_ONCE = 3;
const n = (count: number, one: string) => `${count.toLocaleString()} ${one}${count === 1 ? "" : "s"}`;

/** Upload a folder of old pictures: first shows what the names say, then sends the pictures one by one. */
export function OldPictures({ client }: { client: string }) {
  const router = useRouter();
  const pick = useRef<HTMLInputElement>(null);
  const [rows, setRows] = useState<Row[] | null>(null);
  const [reading, setReading] = useState(false);
  const [sent, setSent] = useState<number | null>(null);
  const stop = useRef(false);

  async function read(list: File[]) {
    // Hidden files of the computer itself (.DS_Store, Thumbs.db) are nobody's pictures.
    const files = list.filter((f) => !/^(\.|thumbs\.db$|desktop\.ini$)/i.test(f.name));
    if (!files.length) return;
    if (files.length > MAX_OLD_PICTURES) return void toast.error(`Choose a folder with at most ${MAX_OLD_PICTURES.toLocaleString()} files. Upload the others after it.`);
    setReading(true);
    const all: Row[] = [];
    for (let i = 0; i < files.length; i += PART) {
      const part = files.slice(i, i + PART).map((file) => ({ file, path: file.webkitRelativePath || file.name }));
      const res = await planOldPicturesAction(part.map((p) => p.path)).catch(() => ({ ok: false as const, error: "No connection. Try again." }));
      if (!res.ok) {
        setReading(false);
        return void toast.error(res.error);
      }
      res.data.rows.forEach((r, j) => all.push({ ...r, ...part[j] }));
    }
    setReading(false);
    setRows(all);
  }

  async function send() {
    if (!rows) return;
    const queue = rows.filter((r) => r.ready);
    const failed: Row[] = [];
    let done = 0;
    stop.current = false;
    setSent(0);
    const worker = async () => {
      for (let r = queue.shift(); r && !stop.current; r = queue.shift()) {
        const form = new FormData();
        form.set("path", r.path);
        form.set("file", r.file);
        try {
          const res = await fetch("/api/v1/ds/pictures/old", { method: "POST", body: form, headers: { "x-requested-with": "portal" } });
          if (!res.ok) {
            const body = (await res.json().catch(() => null)) as { message?: string } | null;
            failed.push({ ...r, ready: true, why: body?.message ?? "Not sent" });
          } else setSent(++done);
        } catch {
          failed.push({ ...r, ready: true, why: "No connection" });
        }
      }
    };
    await Promise.all(Array.from({ length: AT_ONCE }, worker));
    setSent(null);
    if (failed.length) toast.error(`${n(done, "picture")} uploaded, ${failed.length} not. Press Upload to try those again.`);
    else toast.success(stop.current ? `Stopped. ${n(done, "picture")} uploaded.` : `${n(done, "picture")} uploaded.`);
    setRows(failed.length ? failed : null);
    router.refresh();
  }

  const ready = rows?.filter((r) => r.ready) ?? [];
  const bad = rows?.filter((r) => !r.ready) ?? [];
  const count = (label: string | null) => ready.filter((r) => r.category === label).length;
  const labels = [...new Set(ready.flatMap((r) => r.category ?? []))].sort();
  const listed = [...ready.filter((r) => r.why), ...bad];

  return (
    <div className="space-y-3">
      <input
        ref={pick}
        type="file"
        multiple
        className="hidden"
        aria-label="Folder of old pictures"
        {...{ webkitdirectory: "", directory: "" }}
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []);
          e.target.value = "";
          void read(files);
        }}
      />
      <Button variant="outline" disabled={reading || sent !== null} onClick={() => pick.current?.click()} title="Choose a folder with one folder per vehicle, and Before and After inside it">
        <FolderUp className="size-4" aria-hidden /> {reading ? "Reading the names…" : "Upload old pictures"}
      </Button>
      {rows && (
        <section aria-label="Old pictures to upload" className="bg-card space-y-3 rounded-lg border p-4">
          <div>
            <h2 className="font-semibold">
              {ready.length ? `${n(ready.length, "picture")} for ${n(new Set(ready.map((r) => r.plate)).size, "vehicle")} of ${client}` : "No picture can be uploaded"}
            </h2>
            <p className="text-muted-foreground text-sm">
              {[...labels.map((l) => `${l} ${count(l).toLocaleString()}`), count(null) ? `No label ${count(null).toLocaleString()}` : ""].filter(Boolean).join(", ")}
              {ready.length ? ". They are kept on the vehicle and do not count as visits." : "Name each vehicle folder with its number, for example JW-1234."}
            </p>
          </div>
          {!!listed.length && (
            <details>
              <summary className="cursor-pointer text-sm font-medium">{n(listed.length, "file")} to look at</summary>
              <ul className="mt-2 max-h-60 overflow-auto rounded-md border text-sm">
                {listed.slice(0, 300).map((r) => (
                  <li key={r.path} className="flex flex-wrap justify-between gap-x-4 border-b px-3 py-1.5 last:border-0">
                    <span className="min-w-0 break-all">{r.path}</span>
                    <span className="text-muted-foreground">{r.why}</span>
                  </li>
                ))}
              </ul>
            </details>
          )}
          {sent !== null ? (
            <div className="flex flex-wrap items-center gap-3">
              <progress className="h-2 min-w-40 flex-1" max={ready.length} value={sent} aria-label="Uploaded" />
              <span className="text-sm tabular-nums">
                {sent.toLocaleString()} of {ready.length.toLocaleString()}
              </span>
              <Button size="sm" variant="outline" onClick={() => (stop.current = true)}>
                Stop
              </Button>
            </div>
          ) : (
            <div className="flex gap-2">
              {!!ready.length && <Button onClick={() => void send()}>Upload {n(ready.length, "picture")}</Button>}
              <Button variant="ghost" onClick={() => setRows(null)}>
                Cancel
              </Button>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
