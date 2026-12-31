"use client";

import { FolderUp, ImageIcon, ImagePlus, Loader2, UploadCloud } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { NativeSelect } from "@/components/forms/field";
import { COUNT_AGAIN } from "@/components/overview/screen-widgets";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { planOldPicturesAction } from "@/modules/ds/pictures/pictures.actions";
import { MAX_OLD_PICTURES, pictureType, plateKey, plateKeys } from "@/modules/ds/pictures/old-pictures.rules";

export type DropVehicle = { id: string; plate: string };
type Found = { file: File; path: string };
type Row = Found & { key: string; vid: string; category: string | null; date: string | null; ready: boolean; why: string };

/** Names are asked in parts: one request to the server is limited in size. */
const PART = 1000;
const AT_ONCE = 3;
const MAX_GROUPS = 100;
const MAX_SINGLE = 60;
const n = (count: number, one: string) => `${count.toLocaleString()} ${one}${count === 1 ? "" : "s"}`;
const folderOf = (path: string) => path.split("/").slice(0, -1).join("/");
/** Hidden files of the computer itself (.DS_Store, Thumbs.db) are nobody's pictures. */
const hidden = (name: string) => /^(\.|thumbs\.db$|desktop\.ini$)/i.test(name);

/** Every file of what was dropped, folders inside folders included. */
async function filesOf(entries: FileSystemEntry[]): Promise<Found[]> {
  const out: Found[] = [];
  const walk = async (e: FileSystemEntry): Promise<void> => {
    if (out.length > MAX_OLD_PICTURES || hidden(e.name)) return;
    if (e.isFile) {
      const file = await new Promise<File>((ok, no) => (e as FileSystemFileEntry).file(ok, no));
      out.push({ file, path: e.fullPath.replace(/^\//, "") });
      return;
    }
    const reader = (e as FileSystemDirectoryEntry).createReader();
    // A browser gives a folder in parts of about 100 names, until an empty part.
    for (;;) {
      const part = await new Promise<FileSystemEntry[]>((ok, no) => reader.readEntries(ok, no));
      if (!part.length) return;
      for (const x of part) await walk(x);
    }
  };
  for (const e of entries) await walk(e);
  return out;
}

/** A small view of a picture that is still on the computer. */
function Thumb({ file }: { file: File }) {
  const [url, setUrl] = useState("");
  const [bad, setBad] = useState(false);
  useEffect(() => {
    const u = URL.createObjectURL(file);
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [file]);
  if (!url || bad)
    return (
      <span className="bg-muted text-muted-foreground flex size-14 shrink-0 items-center justify-center rounded-md border">
        <ImageIcon className="size-5" aria-hidden />
      </span>
    );
  // eslint-disable-next-line @next/next/no-img-element -- a file on this computer, not a static asset
  return <img src={url} alt={file.name} title={file.name} onError={() => setBad(true)} className="bg-muted size-14 shrink-0 rounded-md border object-cover" loading="lazy" />;
}

/**
 * Drop pictures and folders: the vehicle, the label and the day are read from the names. What cannot be read is asked,
 * with the picture in view. Nothing is sent before "Upload" is pressed. `vehicle`: the page of one vehicle, which gets
 * every picture whose name says nothing else.
 */
export function DropPictures({ vehicles, labels, vehicle }: { vehicles: DropVehicle[]; labels: string[]; vehicle?: DropVehicle }) {
  const router = useRouter();
  const pickFiles = useRef<HTMLInputElement>(null);
  const pickFolder = useRef<HTMLInputElement>(null);
  const stop = useRef(false);
  const [over, setOver] = useState(false);
  const [reading, setReading] = useState(false);
  const [rows, setRows] = useState<Row[] | null>(null);
  const [label, setLabel] = useState("");
  const [sent, setSent] = useState<number | null>(null);
  const known = useMemo(() => plateKeys(vehicles), [vehicles]);
  const plateOf = useMemo(() => new Map(vehicles.map((v) => [v.id, v.plate])), [vehicles]);
  const busy = reading || sent !== null;

  async function read(list: Found[]) {
    const found = list.filter((f) => !hidden(f.file.name));
    if (!found.length) return;
    if (found.length + (rows?.length ?? 0) > MAX_OLD_PICTURES)
      return void toast.error(`At most ${MAX_OLD_PICTURES.toLocaleString()} files at a time. Upload the others after these.`);
    setReading(true);
    const all: Row[] = [];
    for (let i = 0; i < found.length; i += PART) {
      const part = found.slice(i, i + PART);
      const res = await planOldPicturesAction(part.map((p) => ({ path: p.path, size: p.file.size })), vehicle?.id).catch(() => ({ ok: false as const, error: "No connection. Try again." }));
      if (!res.ok) {
        setReading(false);
        return void toast.error(res.error);
      }
      res.data.rows.forEach((r, j) => all.push({ ...r, ...part[j], key: `${part[j].path}|${part[j].file.size}|${part[j].file.lastModified}` }));
    }
    setReading(false);
    // Dropping more adds to what is already here.
    setRows((old) => {
      const seen = new Set((old ?? []).map((r) => r.key));
      return [...(old ?? []), ...all.filter((r) => !seen.has(r.key))];
    });
  }

  const drop = async (e: React.DragEvent) => {
    e.preventDefault();
    setOver(false);
    if (busy) return;
    // The list is empty as soon as this handler waits, so it is read first.
    const entries = Array.from(e.dataTransfer.items).flatMap((i) => i.webkitGetAsEntry?.() ?? []);
    const plain = Array.from(e.dataTransfer.files).map((file) => ({ file, path: file.name }));
    if (!entries.length) return read(plain);
    setReading(true);
    const found = await filesOf(entries).catch(() => null);
    setReading(false);
    if (!found) return void toast.error("This folder could not be read. Try again, or use Choose a folder.");
    await read(found);
  };

  const assign = (keys: string[], vid: string) => {
    const set = new Set(keys);
    setRows((old) => old?.map((r) => (set.has(r.key) ? { ...r, vid, ready: !!vid, why: vid ? "" : "No vehicle in the name" } : r)) ?? null);
  };
  const leaveOut = (keys: string[]) => {
    const set = new Set(keys);
    setRows((old) => {
      const rest = old?.filter((r) => !set.has(r.key)) ?? [];
      return rest.length ? rest : null;
    });
  };

  async function send() {
    if (!rows) return;
    const queue = rows.filter((r) => r.ready);
    const finished = new Set<string>();
    const why = new Map<string, string>();
    let done = 0;
    let there = 0;
    stop.current = false;
    setSent(0);
    const worker = async () => {
      for (let r = queue.shift(); r && !stop.current; r = queue.shift()) {
        const form = new FormData();
        form.set("path", r.path);
        form.set("vid", r.vid);
        if (label) form.set("category", label);
        form.set("file", r.file);
        try {
          const res = await fetch("/api/v1/ds/pictures/old", { method: "POST", body: form, headers: { "x-requested-with": "portal" } });
          const body = (await res.json().catch(() => null)) as { message?: string; stored?: boolean; data?: { stored?: boolean } } | null;
          if (!res.ok) why.set(r.key, body?.message ?? "Not sent");
          else {
            finished.add(r.key);
            if ((body?.data ?? body)?.stored === false) there++;
            else done++;
            setSent(done + there);
          }
        } catch {
          why.set(r.key, "No connection");
        }
      }
    };
    await Promise.all(Array.from({ length: AT_ONCE }, worker));
    setSent(null);
    const said = [`${n(done, "picture")} uploaded`, there ? `${there.toLocaleString()} already there` : "", why.size ? `${why.size.toLocaleString()} not sent` : ""].filter(Boolean).join(", ");
    if (why.size) toast.error(`${said}. Press Upload to try those again.`);
    else toast.success(stop.current ? `Stopped. ${said}.` : `${said}.`);
    // What was not sent, or still needs a vehicle, stays on the screen.
    setRows((old) => {
      const rest = old?.filter((r) => !finished.has(r.key) && (r.ready || !r.vid) && pictureType(r.path)).map((r) => ({ ...r, why: why.get(r.key) ?? r.why })) ?? [];
      return rest.length ? rest : null;
    });
    router.refresh();
    window.dispatchEvent(new Event(COUNT_AGAIN));
  }

  const ready = rows?.filter((r) => r.ready) ?? [];
  const asked = rows?.filter((r) => !r.ready && !r.vid && pictureType(r.path)) ?? [];
  const skipped = rows?.filter((r) => !r.ready && (r.vid || !pictureType(r.path))) ?? [];
  const problems = [...ready.filter((r) => r.why), ...skipped];
  const noLabel = ready.filter((r) => !r.category).length;
  const by = (list: Row[], of: (r: Row) => string) => {
    const m = new Map<string, Row[]>();
    for (const r of list) (m.get(of(r)) ?? m.set(of(r), []).get(of(r))!).push(r);
    return [...m];
  };
  const cars = by(ready, (r) => r.vid).sort((a, b) => (plateOf.get(a[0]) ?? "").localeCompare(plateOf.get(b[0]) ?? ""));
  const folders = by(asked, (r) => folderOf(r.path));

  return (
    <section
      aria-label="Add pictures"
      className="space-y-3"
      onDragOver={(e) => {
        e.preventDefault();
        if (!busy) setOver(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false);
      }}
      onDrop={(e) => void drop(e)}
    >
      <input
        ref={pickFiles}
        type="file"
        multiple
        accept="image/*,.heic"
        className="hidden"
        aria-label="Pictures to add"
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []);
          e.target.value = "";
          void read(files.map((file) => ({ file, path: file.name })));
        }}
      />
      <input
        ref={pickFolder}
        type="file"
        multiple
        className="hidden"
        aria-label="Folder of pictures to add"
        {...{ webkitdirectory: "", directory: "" }}
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []);
          e.target.value = "";
          void read(files.map((file) => ({ file, path: file.webkitRelativePath || file.name })));
        }}
      />
      <div className={cn("bg-card flex flex-wrap items-center gap-4 rounded-lg border-2 border-dashed p-5 transition-colors", over && "border-primary bg-primary/5")}>
        {reading ? <Loader2 className="text-muted-foreground size-8 animate-spin" aria-hidden /> : <UploadCloud className="text-muted-foreground size-8" aria-hidden />}
        <div className="min-w-56 flex-1">
          <p className="font-medium">{reading ? "Reading the names" : "Drop pictures or folders here"}</p>
          <p className="text-muted-foreground text-sm">
            {vehicle
              ? `They go to ${vehicle.plate}, unless the name holds another vehicle number.`
              : "The vehicle number, the label and the day are read from the folder and file names. You choose the vehicle where a name says nothing."}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" disabled={busy} onClick={() => pickFiles.current?.click()}>
            <ImagePlus aria-hidden /> Choose pictures
          </Button>
          <Button variant="outline" disabled={busy} onClick={() => pickFolder.current?.click()}>
            <FolderUp aria-hidden /> Choose a folder
          </Button>
        </div>
      </div>

      {rows && (
        <div className="bg-card space-y-4 rounded-lg border p-4">
          <datalist id="drop-plates">
            {vehicles.map((v) => (
              <option key={v.id} value={v.plate} />
            ))}
          </datalist>

          {!!folders.length && (
            <div className="space-y-3">
              <h2 className="font-semibold">Which vehicle? {n(asked.length, "picture")} without a vehicle number</h2>
              {folders.slice(0, MAX_GROUPS).map(([folder, list]) => (
                <div key={folder} className="space-y-3 rounded-md border border-amber-500/40 p-3">
                  <div className="flex flex-wrap items-center gap-3">
                    <span className="min-w-0 flex-1 text-sm break-all">
                      {folder || "Single pictures"} <span className="text-muted-foreground">({n(list.length, "picture")})</span>
                    </span>
                    <PlateInput label={`Vehicle for all of ${folder || "these pictures"}`} placeholder="Vehicle for all" known={known} disabled={busy} onPick={(vid) => assign(list.map((r) => r.key), vid)} />
                    <Button size="sm" variant="ghost" disabled={busy} onClick={() => leaveOut(list.map((r) => r.key))}>
                      Leave out
                    </Button>
                  </div>
                  <ul className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
                    {list.slice(0, MAX_SINGLE).map((r) => (
                      <li key={r.key} className="flex items-center gap-2">
                        <Thumb file={r.file} />
                        <div className="min-w-0 flex-1">
                          <span className="text-muted-foreground block truncate text-xs">{r.file.name}</span>
                          <PlateInput label={`Vehicle for ${r.file.name}`} placeholder="Vehicle number" known={known} disabled={busy} onPick={(vid) => assign([r.key], vid)} />
                        </div>
                      </li>
                    ))}
                  </ul>
                  {list.length > MAX_SINGLE && <p className="text-muted-foreground text-xs">And {n(list.length - MAX_SINGLE, "more picture")}. Choose one vehicle for all of them above.</p>}
                </div>
              ))}
            </div>
          )}

          <div className="space-y-2">
            <h2 className="font-semibold">{ready.length ? `Ready: ${n(ready.length, "picture")} for ${n(cars.length, "vehicle")}` : "No picture is ready yet"}</h2>
            <ul className="divide-y">
              {cars.slice(0, MAX_GROUPS).map(([vid, list]) => (
                <li key={vid} className="flex flex-wrap items-center gap-3 py-2">
                  <div className="w-44 shrink-0">
                    <span className="block font-mono text-sm font-medium">{plateOf.get(vid) ?? vid}</span>
                    <span className="text-muted-foreground block text-xs">
                      {by(list, (r) => r.category ?? (label || "No label"))
                        .map(([l, rs]) => `${l} ${rs.length}`)
                        .join(", ")}
                    </span>
                  </div>
                  <div className="flex min-w-0 flex-1 items-center gap-1.5 overflow-hidden">
                    {list.slice(0, 6).map((r) => (
                      <Thumb key={r.key} file={r.file} />
                    ))}
                    {list.length > 6 && <span className="text-muted-foreground text-sm">+{list.length - 6}</span>}
                  </div>
                  <Button size="sm" variant="ghost" disabled={busy} onClick={() => assign(list.map((r) => r.key), "")}>
                    Other vehicle
                  </Button>
                  <Button size="sm" variant="ghost" disabled={busy} onClick={() => leaveOut(list.map((r) => r.key))}>
                    Leave out
                  </Button>
                </li>
              ))}
            </ul>
            {cars.length > MAX_GROUPS && <p className="text-muted-foreground text-xs">And {n(cars.length - MAX_GROUPS, "more vehicle")}.</p>}
          </div>

          {!!problems.length && (
            <details>
              <summary className="cursor-pointer text-sm font-medium">{n(problems.length, "file")} to look at</summary>
              <ul className="mt-2 max-h-60 overflow-auto rounded-md border text-sm">
                {problems.slice(0, 300).map((r) => (
                  <li key={r.key} className="flex flex-wrap justify-between gap-x-4 border-b px-3 py-1.5 last:border-0">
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
            <div className="flex flex-wrap items-center gap-2">
              {!!ready.length && <Button onClick={() => void send()}>Upload {n(ready.length, "picture")}</Button>}
              {!!noLabel && (
                <NativeSelect className="w-60" aria-label="Label for pictures without one" value={label} onChange={(e) => setLabel(e.target.value)}>
                  <option value="">Leave {noLabel.toLocaleString()} without a label</option>
                  {labels.map((l) => (
                    <option key={l} value={l}>
                      Label them {l}
                    </option>
                  ))}
                </NativeSelect>
              )}
              <Button variant="ghost" onClick={() => setRows(null)}>
                Cancel
              </Button>
            </div>
          )}
        </div>
      )}
    </section>
  );
}

/** Type or pick a vehicle number. It counts as soon as it is a vehicle of this client. */
function PlateInput({ label, placeholder, known, disabled, onPick }: { label: string; placeholder: string; known: ReadonlyMap<string, string>; disabled: boolean; onPick: (vid: string) => void }) {
  const [text, setText] = useState("");
  const [wrong, setWrong] = useState(false);
  const pick = (value: string) => {
    const vid = known.get(plateKey(value));
    if (vid) onPick(vid);
    else setWrong(!!value.trim());
  };
  return (
    <Input
      list="drop-plates"
      className="h-8 w-44 text-sm"
      aria-label={label}
      aria-invalid={wrong}
      title={wrong ? "No vehicle of this client has this number" : undefined}
      placeholder={placeholder}
      value={text}
      disabled={disabled}
      onChange={(e) => {
        setText(e.target.value);
        setWrong(false);
        // Picked from the list: no need to press Enter.
        if (!(e.nativeEvent as InputEvent).inputType || (e.nativeEvent as InputEvent).inputType === "insertReplacementText") pick(e.target.value);
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          pick(text);
        }
      }}
      onBlur={() => pick(text)}
    />
  );
}
