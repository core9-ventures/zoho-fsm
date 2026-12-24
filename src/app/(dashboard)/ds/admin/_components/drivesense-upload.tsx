"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Loader2, Upload } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { driveSenseUploadAction } from "@/modules/ds/importer/importer.actions";

type Result = Extract<Awaited<ReturnType<typeof driveSenseUploadAction>>, { ok: true }>["data"];

/** Admin › Bulk import › DriveSense files: check the Vehicle Information exports, then load them. Super Admin. */
export function DriveSenseUpload() {
  const router = useRouter();
  const [files, setFiles] = useState<File[]>([]);
  const [r, setR] = useState<Result | null>(null);
  const [pending, start] = useTransition();

  const send = (list: File[], apply: boolean) =>
    start(async () => {
      const fd = new FormData();
      for (const f of list) fd.append("files", f);
      fd.set("apply", apply ? "1" : "0");
      const res = await driveSenseUploadAction(fd);
      if (!res.ok) {
        toast.error(res.error);
        return;
      }
      setR(res.data);
      if (apply) {
        toast.success("DriveSense files loaded");
        router.refresh();
      }
    });

  return (
    <div className="space-y-4">
      <p className="text-muted-foreground text-sm">
        Download <b>Vehicle Information</b> from each DriveSense account (Unilever&apos;s account with Allied, KKC and
        Haq; Magnum; Nestlé Dedicated; Nestlé ND) and choose them all together. The portal first shows what would
        change; nothing is saved until you press <b>Load</b>.
      </p>
      <div className="flex flex-wrap items-center gap-3">
        <label className="hover:bg-accent inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-md border px-3 text-sm">
          <Upload className="size-4" /> {files.length ? `${files.length} file(s) chosen` : "Choose DriveSense files"}
          <input
            type="file"
            accept=".xlsx"
            multiple
            className="hidden"
            onChange={(e) => {
              const list = Array.from(e.target.files ?? []);
              setFiles(list);
              setR(null);
              if (list.length) send(list, false);
              e.target.value = "";
            }}
          />
        </label>
        {pending && <Loader2 className="size-4 animate-spin" />}
        {r && !r.applied && (
          <Button size="sm" disabled={pending} onClick={() => send(files, true)}>
            Load these files
          </Button>
        )}
        {r?.applied && <Badge className="border-0 bg-emerald-600/15 text-emerald-700">Loaded</Badge>}
      </div>

      {r && (
        <>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>File</TableHead>
                <TableHead className="text-right">Vehicles</TableHead>
                <TableHead>Updates the fleet of</TableHead>
                <TableHead className="text-right">Used only to check devices</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {r.files.map((f) => (
                <TableRow key={f.name}>
                  <TableCell className="font-mono text-xs">{f.name}</TableCell>
                  <TableCell className="text-right">{f.vehicles}</TableCell>
                  <TableCell>{f.loads || "—"}</TableCell>
                  <TableCell className="text-right">{f.checkOnly}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>

          {r.clients.length > 0 && (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Client</TableHead>
                  <TableHead className="text-right">In file</TableHead>
                  <TableHead className="text-right">New vehicles</TableHead>
                  <TableHead className="text-right">Made active</TableHead>
                  <TableHead className="text-right">New devices</TableHead>
                  <TableHead className="text-right">Devices replaced</TableHead>
                  <TableHead className="text-right">Active but not in file</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {r.clients.map((c) => (
                  <TableRow key={c.client}>
                    <TableCell>{c.client}</TableCell>
                    <TableCell className="text-right">{c.inFile}</TableCell>
                    <TableCell className="text-right">{c.added}</TableCell>
                    <TableCell className="text-right">{c.madeActive}</TableCell>
                    <TableCell className="text-right">{c.devicesAdded}</TableCell>
                    <TableCell className="text-right">{c.devicesTakenOut}</TableCell>
                    <TableCell className="text-right">{c.activeButNotInFile}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}

          <div className="space-y-1">
            <p className="text-sm font-medium">
              Devices shown at two clients: {r.clashes.length}
              {r.applied && ` · vehicles left with no device: ${r.vehiclesLeftWithoutDevice}`}
            </p>
            {r.clashes.length ? (
              <ul className="text-muted-foreground max-h-64 overflow-auto rounded-md border p-2 font-mono text-xs">
                {r.clashes.map((c) => (
                  <li key={c}>{c}</li>
                ))}
              </ul>
            ) : (
              <p className="text-muted-foreground text-sm">None: every device is at one client only.</p>
            )}
          </div>
        </>
      )}
    </div>
  );
}
