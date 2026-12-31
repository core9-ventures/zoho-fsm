"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Download, Loader2, Upload } from "lucide-react";
import { toast } from "sonner";
import { NativeSelect } from "@/components/forms/field";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { AREAS, IMPORT, type Area } from "@/modules/ds/bulk/bulk.rules";
import { previewImportAction, runImportAction } from "@/modules/ds/bulk/bulk.actions";

type Preview = {
  counts: { Valid: number; Duplicate: number; Error: number };
  rows: { row: Record<string, string>; status: string; issues: string[] }[];
  problems: { row: string; status: string; issues: string }[];
};

/** Admin › Bulk import (legacy admin.js:150-198): choose an area, check the file, import the valid rows. */
export function BulkImport() {
  const router = useRouter();
  const [area, setArea] = useState<Area>("Fleet");
  const [file, setFile] = useState<File | null>(null);
  const [p, setP] = useState<Preview | null>(null);
  const [pending, start] = useTransition();
  const form = () => {
    const fd = new FormData();
    fd.set("area", area);
    fd.set("file", file!);
    return fd;
  };
  const cols = IMPORT[area];

  const errorReport = () => {
    const csv = [
      "Row,Status,Issues",
      ...p!.problems.map((x) => `${x.row},${x.status},"${x.issues.replace(/"/g, '""')}"`),
    ].join("\n");
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
    a.download = `${area.toLowerCase()}-import-errors.csv`;
    a.click();
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        <label className="space-y-1 text-sm">
          <span>Import area</span>
          <NativeSelect
            className="w-48"
            value={area}
            onChange={(e) => {
              setArea(e.target.value as Area);
              setP(null);
            }}
          >
            {AREAS.map((a) => (
              <option key={a}>{a}</option>
            ))}
          </NativeSelect>
        </label>
        <Button variant="outline" asChild>
          <a href={`/api/v1/ds/imports/template?area=${area}`}>
            <Download /> Download template
          </a>
        </Button>
        <label className="hover:bg-accent inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-md border px-3 text-sm">
          <Upload className="size-4" /> {file ? file.name : "Choose CSV or XLSX file"}
          <input
            type="file"
            accept=".csv,.xlsx"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0] ?? null;
              setFile(f);
              setP(null);
              if (!f) return;
              const fd = new FormData();
              fd.set("area", area);
              fd.set("file", f);
              start(async () => {
                const res = await previewImportAction(fd);
                if (!res.ok) toast.error(res.error);
                else setP(res.data);
              });
            }}
          />
        </label>
        {pending && <Loader2 className="size-4 animate-spin" />}
      </div>
      <p className="text-muted-foreground text-xs">
        Columns:{" "}
        {cols.map((c, i) => (
          <span key={c}>
            {c.endsWith("*") ? <b>{c.slice(0, -1)}</b> : c}
            {i < cols.length - 1 ? ", " : ""}
          </span>
        ))}
        . Bold columns are required. Dates as YYYY-MM-DD.
        {area === "Installations" && " An installation older than what is on the vehicle now goes into the history only, so the device fitted today stays."}
      </p>
      {p && (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <Badge className="border-0 bg-emerald-600/15 text-emerald-700">{p.counts.Valid} valid</Badge>
            <Badge className="border-0 bg-amber-500/15 text-amber-700">{p.counts.Duplicate} duplicates</Badge>
            <Badge variant="destructive">{p.counts.Error} errors</Badge>
            <div className="ml-auto flex gap-2">
              <Button variant="outline" size="sm" disabled={!p.problems.length} onClick={errorReport}>
                Error report
              </Button>
              <Button
                size="sm"
                disabled={pending || !p.counts.Valid}
                onClick={() =>
                  start(async () => {
                    const res = await runImportAction(form());
                    if (!res.ok) {
                      toast.error(res.error);
                      return;
                    }
                    toast.success(
                      `Imported ${res.data.imported} row(s)${res.data.history ? `, ${res.data.history} into the history only` : ""}${res.data.failed.length ? `, ${res.data.failed.length} failed` : ""}`,
                    );
                    if (res.data.failed.length) toast.error(res.data.failed.slice(0, 3).join(" · "));
                    setP(null);
                    setFile(null);
                    router.refresh();
                  })
                }
              >
                Import {p.counts.Valid} valid rows
              </Button>
            </div>
          </div>
          <div className="max-h-[440px] overflow-auto rounded-md border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Row</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Issues</TableHead>
                  {cols.map((c) => (
                    <TableHead key={c}>{c.replace("*", "")}</TableHead>
                  ))}
                </TableRow>
              </TableHeader>
              <TableBody>
                {p.rows.map((r) => (
                  <TableRow key={r.row._row}>
                    <TableCell>{r.row._row}</TableCell>
                    <TableCell>
                      <Badge
                        variant={
                          r.status === "Valid" ? "outline" : r.status === "Duplicate" ? "secondary" : "destructive"
                        }
                      >
                        {r.status}
                      </Badge>
                    </TableCell>
                    <TableCell className="min-w-48 text-xs whitespace-normal">{r.issues.join("; ")}</TableCell>
                    {cols.map((c) => (
                      <TableCell key={c} className="text-xs">
                        {r.row[c.replace("*", "")] ?? ""}
                      </TableCell>
                    ))}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </>
      )}
    </div>
  );
}
