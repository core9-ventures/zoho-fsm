"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { Download, Loader2, Upload } from "lucide-react";
import { toast } from "sonner";
import { ExportButton } from "@/components/domain/excel-import";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import type { ImportPreview, ImportResult, ImportValues } from "@/modules/devices/devices.schema";

type Envelope<T> = { success: boolean; message: string; data?: T; errors?: Record<string, string[]> };

async function send<T>(file: File, extra: Record<string, string>): Promise<T> {
  const body = new FormData();
  body.set("file", file);
  for (const [k, v] of Object.entries(extra)) body.set(k, v);
  const res = await fetch("/api/v1/devices/import", { method: "POST", body }).catch(() => null);
  if (!res) throw new Error("Could not reach the server. Check your connection and try again.");
  const json = (await res.json().catch(() => null)) as Envelope<T> | null;
  if (!res.ok || !json?.success || json.data === undefined) {
    throw new Error(json?.errors?.file?.[0] ?? json?.message ?? "The upload failed. Please try again.");
  }
  return json.data;
}

const same = (v: ImportValues) => `${v.simNo} · ${v.deviceType} · ${v.imei}`;
const SHOWN_INVALID = 50;

/**
 * Admin upload of the device stock (Excel). The file is checked first without saving anything; a Device ID that is
 * already in stock with other values is shown side by side, and the office picks which version stays.
 */
export function DeviceImport() {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [checking, setChecking] = useState(false);
  const [saving, setSaving] = useState(false);
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  /** Device IDs of the conflicts where the file's (new) values replace the stored ones. */
  const [useNew, setUseNew] = useState<Set<string>>(new Set());
  const [error, setError] = useState("");

  function close() {
    if (saving) return;
    setPreview(null);
    setFile(null);
    setUseNew(new Set());
    setError("");
    if (input.current) input.current.value = "";
  }

  async function choose(f: File | undefined) {
    if (!f) return;
    setFile(f);
    setError("");
    setChecking(true);
    try {
      setPreview(await send<ImportPreview>(f, { dryRun: "1" }));
      setUseNew(new Set());
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not check the file.");
      setFile(null);
      if (input.current) input.current.value = "";
    } finally {
      setChecking(false);
    }
  }

  async function save() {
    if (!file) return;
    setSaving(true);
    setError("");
    try {
      const res = await send<ImportResult>(file, { update: JSON.stringify([...useNew]) });
      const parts = [`${res.added} added`];
      if (res.updated) parts.push(`${res.updated} updated`);
      if (res.kept) parts.push(`${res.kept} kept as before`);
      if (res.invalid.length) parts.push(`${res.invalid.length} skipped`);
      toast.success(`Device stock saved: ${parts.join(", ")}.`);
      setSaving(false);
      close();
      router.refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "The upload failed. Please try again.");
      setSaving(false);
    }
  }

  const toggle = (id: string, on: boolean) =>
    setUseNew((cur) => {
      const next = new Set(cur);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });

  const nothing = !!preview && preview.newCount === 0 && useNew.size === 0;

  return (
    <Card>
      <CardContent className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <p className="font-medium">Upload devices from Excel</p>
          <p className="text-muted-foreground text-sm">
            Columns: Device ID, SIM No, Device Model, IMEI. The file is checked first, nothing is saved until you confirm.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" asChild>
            <a href="/api/v1/devices/sample" download>
              <Download /> Sample file
            </a>
          </Button>
          <ExportButton exportUrl="/api/v1/devices/export" />
          <input
            ref={input}
            type="file"
            accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            className="sr-only"
            aria-label="Choose the Excel file"
            onChange={(e) => void choose(e.target.files?.[0])}
          />
          <Button type="button" onClick={() => input.current?.click()} disabled={checking}>
            {checking ? <Loader2 className="animate-spin" /> : <Upload />} {checking ? "Checking…" : "Upload Excel"}
          </Button>
        </div>
      </CardContent>

      <Dialog open={!!preview} onOpenChange={(o) => !o && close()}>
        <DialogContent className="max-h-[90svh] overflow-y-auto sm:max-w-3xl">
          <DialogHeader>
            <DialogTitle>Check the file{file ? `: ${file.name}` : ""}</DialogTitle>
            <DialogDescription>
              {preview?.total} row{preview?.total === 1 ? "" : "s"} read. Nothing is saved yet.
            </DialogDescription>
          </DialogHeader>

          {preview && (
            <div className="space-y-4 text-sm">
              <ul className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                <li className="rounded-md border p-2">
                  <p className="text-lg font-semibold">{preview.newCount}</p>
                  <p className="text-muted-foreground text-xs">new devices</p>
                </li>
                <li className="rounded-md border p-2">
                  <p className="text-lg font-semibold">{preview.unchangedCount}</p>
                  <p className="text-muted-foreground text-xs">already in stock, same</p>
                </li>
                <li className="rounded-md border p-2">
                  <p className="text-lg font-semibold">{preview.conflicts.length}</p>
                  <p className="text-muted-foreground text-xs">in stock with other values</p>
                </li>
                <li className="rounded-md border p-2">
                  <p className="text-destructive text-lg font-semibold">{preview.invalid.length}</p>
                  <p className="text-muted-foreground text-xs">wrong rows (skipped)</p>
                </li>
              </ul>

              {preview.conflicts.length > 0 && (
                <section aria-label="Devices already in stock with other values" className="space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="font-medium">
                      These Device IDs are already in stock with other values. Choose which version stays.
                    </p>
                    <div className="flex gap-2">
                      <Button type="button" size="sm" variant="outline" onClick={() => setUseNew(new Set())}>
                        Keep all old
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => setUseNew(new Set(preview.conflicts.map((c) => c.deviceId)))}
                      >
                        Use all new
                      </Button>
                    </div>
                  </div>
                  <ul className="divide-y rounded-md border">
                    {preview.conflicts.map((c) => {
                      const isNew = useNew.has(c.deviceId);
                      return (
                        <li key={c.deviceId} className="space-y-2 p-3">
                          <p className="font-mono font-medium">
                            {c.deviceId} <span className="text-muted-foreground text-xs font-sans">(row {c.row})</span>
                            {c.existing.status === "USED" && (
                              <span className="text-muted-foreground ml-2 text-xs font-sans">installed on a vehicle</span>
                            )}
                          </p>
                          <div className="grid gap-2 sm:grid-cols-2">
                            <label
                              className={`flex cursor-pointer items-start gap-2 rounded-md border p-2 ${!isNew ? "border-primary bg-primary/5" : ""}`}
                            >
                              <input
                                type="radio"
                                name={`keep-${c.deviceId}`}
                                checked={!isNew}
                                onChange={() => toggle(c.deviceId, false)}
                                className="mt-1"
                              />
                              <span>
                                <span className="block font-medium">Keep old (in stock)</span>
                                <span className="text-muted-foreground font-mono text-xs break-all">{same(c.existing)}</span>
                              </span>
                            </label>
                            <label
                              className={`flex cursor-pointer items-start gap-2 rounded-md border p-2 ${isNew ? "border-primary bg-primary/5" : ""}`}
                            >
                              <input
                                type="radio"
                                name={`keep-${c.deviceId}`}
                                checked={isNew}
                                onChange={() => toggle(c.deviceId, true)}
                                className="mt-1"
                              />
                              <span>
                                <span className="block font-medium">Use new (from file)</span>
                                <span className="text-muted-foreground font-mono text-xs break-all">{same(c.incoming)}</span>
                              </span>
                            </label>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                </section>
              )}

              {preview.invalid.length > 0 && (
                <section aria-label="Wrong rows" className="space-y-2">
                  <p className="font-medium">Wrong rows are skipped. Fix them in the file and upload again.</p>
                  <ul className="max-h-48 divide-y overflow-y-auto rounded-md border">
                    {preview.invalid.slice(0, SHOWN_INVALID).map((i) => (
                      <li key={i.row} className="p-2">
                        <span className="font-medium">Row {i.row}</span>
                        {i.deviceId && <span className="text-muted-foreground font-mono"> · {i.deviceId}</span>}
                        <span className="text-destructive block text-xs">{i.reason}</span>
                      </li>
                    ))}
                    {preview.invalid.length > SHOWN_INVALID && (
                      <li className="text-muted-foreground p-2 text-xs">
                        and {preview.invalid.length - SHOWN_INVALID} more.
                      </li>
                    )}
                  </ul>
                </section>
              )}

              {error && (
                <p role="alert" className="text-destructive">
                  {error}
                </p>
              )}
            </div>
          )}

          <DialogFooter>
            <Button type="button" variant="outline" onClick={close} disabled={saving}>
              Cancel
            </Button>
            <Button type="button" onClick={() => void save()} disabled={saving || nothing}>
              {saving && <Loader2 className="animate-spin" />}
              {nothing
                ? "Nothing to save"
                : saving
                  ? "Saving…"
                  : `Save (${preview?.newCount ?? 0} new${useNew.size ? `, ${useNew.size} updated` : ""})`}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
}
