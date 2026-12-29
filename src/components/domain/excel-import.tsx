"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useRef, useState } from "react";
import { Download, FileDown, Loader2, Upload } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import type { ImportOutcome, ImportReport } from "@/lib/excel-import";

type Envelope<T> = { success: boolean; message: string; data?: T; errors?: Record<string, string[]> };

async function send<T>(url: string, file: File, extra: Record<string, string>): Promise<T> {
  const body = new FormData();
  body.set("file", file);
  for (const [k, v] of Object.entries(extra)) body.set(k, v);
  const res = await fetch(url, { method: "POST", body }).catch(() => null);
  if (!res) throw new Error("Could not reach the server. Check your connection and try again.");
  const json = (await res.json().catch(() => null)) as Envelope<T> | null;
  if (!res.ok || !json?.success || json.data === undefined) {
    throw new Error(json?.errors?.file?.[0] ?? json?.message ?? "The upload failed. Please try again.");
  }
  return json.data;
}

const SHOWN_INVALID = 50;

type Props = {
  /** The import endpoint, e.g. /api/v1/customers/import. */
  importUrl: string;
  /** The sample file endpoint. */
  sampleUrl: string;
  /** What is imported, for the texts: "customers", "assets". */
  noun: string;
  /** The columns, shown under the button. */
  columns: string;
};

/**
 * Upload an Excel file of records. The file is checked first without saving anything; records that already exist with
 * other values are shown old against new, and the office picks which version stays. A sample file in the layout the
 * system reads is one click away.
 */
export function ExcelImport({ importUrl, sampleUrl, noun, columns }: Props) {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [checking, setChecking] = useState(false);
  const [saving, setSaving] = useState(false);
  const [report, setReport] = useState<ImportReport | null>(null);
  /** Keys of the choices where the file's (new) values replace the stored ones. */
  const [useNew, setUseNew] = useState<Set<string>>(new Set());
  const [error, setError] = useState("");

  function close() {
    if (saving) return;
    setReport(null);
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
      setReport(await send<ImportReport>(importUrl, f, { dryRun: "1" }));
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
      const res = await send<ImportOutcome>(importUrl, file, { update: JSON.stringify([...useNew]) });
      toast.success(`Saved: ${res.message}.`);
      setSaving(false);
      close();
      router.refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "The upload failed. Please try again.");
      setSaving(false);
    }
  }

  const toggle = (key: string, on: boolean) =>
    setUseNew((cur) => {
      const next = new Set(cur);
      if (on) next.add(key);
      else next.delete(key);
      return next;
    });

  const newTotal = report?.added.reduce((n, a) => n + a.count, 0) ?? 0;
  const nothing = !!report && newTotal === 0 && useNew.size === 0;

  return (
    <>
      <Button type="button" variant="outline" asChild>
        <a href={sampleUrl} download title={`Example file with dummy rows. Columns: ${columns}`}>
          <Download /> Sample file
        </a>
      </Button>
      <input
        ref={input}
        type="file"
        accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
        className="sr-only"
        aria-label={`Choose the Excel file of ${noun}`}
        onChange={(e) => void choose(e.target.files?.[0])}
      />
      <Button type="button" variant="outline" onClick={() => input.current?.click()} disabled={checking}>
        {checking ? <Loader2 className="animate-spin" /> : <Upload />} {checking ? "Checking…" : "Import Excel"}
      </Button>

      <Dialog open={!!report} onOpenChange={(o) => !o && close()}>
        <DialogContent className="max-h-[90svh] overflow-y-auto sm:max-w-3xl">
          <DialogHeader>
            <DialogTitle>Check the file{file ? `: ${file.name}` : ""}</DialogTitle>
            <DialogDescription>
              {report?.total} row{report?.total === 1 ? "" : "s"} read. Nothing is saved yet. Columns: {columns}.
            </DialogDescription>
          </DialogHeader>

          {report && (
            <div className="space-y-4 text-sm">
              <ul className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                {report.added.map((a) => (
                  <li key={a.label} className="rounded-md border p-2">
                    <p className="text-lg font-semibold">{a.count}</p>
                    <p className="text-muted-foreground text-xs">{a.label}</p>
                  </li>
                ))}
                <li className="rounded-md border p-2">
                  <p className="text-lg font-semibold">{report.unchangedCount}</p>
                  <p className="text-muted-foreground text-xs">already saved, same</p>
                </li>
                <li className="rounded-md border p-2">
                  <p className="text-lg font-semibold">{report.choices.length}</p>
                  <p className="text-muted-foreground text-xs">saved with other values</p>
                </li>
                <li className="rounded-md border p-2">
                  <p className="text-destructive text-lg font-semibold">{report.invalid.length}</p>
                  <p className="text-muted-foreground text-xs">wrong rows (skipped)</p>
                </li>
              </ul>

              {report.choices.length > 0 && (
                <section aria-label="Records that already exist with other values" className="space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="font-medium">These already exist with other values. Choose which version stays.</p>
                    <div className="flex gap-2">
                      <Button type="button" size="sm" variant="outline" onClick={() => setUseNew(new Set())}>
                        Keep all old
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => setUseNew(new Set(report.choices.map((c) => c.key)))}
                      >
                        Use all new
                      </Button>
                    </div>
                  </div>
                  <ul className="divide-y rounded-md border">
                    {report.choices.map((c) => {
                      const isNew = useNew.has(c.key);
                      const show = (side: "old" | "new") =>
                        c.changes.map((x) => `${x.field}: ${x[side] || "empty"}`).join(" · ");
                      return (
                        <li key={c.key} className="space-y-2 p-3">
                          <p className="font-medium">
                            {c.label}{" "}
                            <span className="text-muted-foreground text-xs font-normal">
                              ({c.what}, row {c.row})
                            </span>
                          </p>
                          <div className="grid gap-2 sm:grid-cols-2">
                            <label
                              className={`flex cursor-pointer items-start gap-2 rounded-md border p-2 ${!isNew ? "border-primary bg-primary/5" : ""}`}
                            >
                              <input
                                type="radio"
                                name={`keep-${c.key}`}
                                checked={!isNew}
                                onChange={() => toggle(c.key, false)}
                                className="mt-1"
                              />
                              <span>
                                <span className="block font-medium">Keep old (saved)</span>
                                <span className="text-muted-foreground text-xs break-words">{show("old")}</span>
                              </span>
                            </label>
                            <label
                              className={`flex cursor-pointer items-start gap-2 rounded-md border p-2 ${isNew ? "border-primary bg-primary/5" : ""}`}
                            >
                              <input
                                type="radio"
                                name={`keep-${c.key}`}
                                checked={isNew}
                                onChange={() => toggle(c.key, true)}
                                className="mt-1"
                              />
                              <span>
                                <span className="block font-medium">Use new (from file)</span>
                                <span className="text-muted-foreground text-xs break-words">{show("new")}</span>
                              </span>
                            </label>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                </section>
              )}

              {report.invalid.length > 0 && (
                <section aria-label="Wrong rows" className="space-y-2">
                  <p className="font-medium">Wrong rows are skipped. Fix them in the file and upload again.</p>
                  <ul className="max-h-48 divide-y overflow-y-auto rounded-md border">
                    {report.invalid.slice(0, SHOWN_INVALID).map((i) => (
                      <li key={`${i.row}-${i.reason}`} className="p-2">
                        <span className="font-medium">Row {i.row}</span>
                        {i.label && <span className="text-muted-foreground"> · {i.label}</span>}
                        <span className="text-destructive block text-xs">{i.reason}</span>
                      </li>
                    ))}
                    {report.invalid.length > SHOWN_INVALID && (
                      <li className="text-muted-foreground p-2 text-xs">
                        and {report.invalid.length - SHOWN_INVALID} more.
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
                  : `Save (${newTotal} new${useNew.size ? `, ${useNew.size} updated` : ""})`}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

const FILTERS_NOT_SENT = new Set(["page", "pageSize", "sortBy", "sortDir"]);

/** Downloads the list the page shows (its search and filters, not the page number) as an Excel file. */
export function ExportButton({ exportUrl, extra }: { exportUrl: string; extra?: Record<string, string> }) {
  const sp = useSearchParams();
  const params = new URLSearchParams();
  sp.forEach((value, key) => {
    if (!FILTERS_NOT_SENT.has(key) && value) params.set(key, value);
  });
  // Filters the page keeps outside the address (for example the open tab) win over the address.
  for (const [key, value] of Object.entries(extra ?? {})) params.set(key, value);
  const href = params.size ? `${exportUrl}?${params.toString()}` : exportUrl;
  return (
    <Button type="button" variant="outline" asChild>
      <a href={href} download title="Download this list, with the filters you have set, as an Excel file">
        <FileDown /> Export Excel
      </a>
    </Button>
  );
}
