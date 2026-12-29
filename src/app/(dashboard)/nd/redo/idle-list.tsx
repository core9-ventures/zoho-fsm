"use client";

import { useRef, useState, useTransition } from "react";
import { Loader2, Upload } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { decideIdleVehiclesAction, importInstalledVehiclesAction } from "@/modules/nd/nd.actions";

export type IdleRow = {
  id: string;
  vehicle: string;
  device: string;
  fleet: string;
  installed: string;
  installedAgo: string;
  idle: string;
  lastTrip: string;
  online: string;
  long: boolean;
};

const DONE = { REMOVE: "sent to Removal", PERMANENT: "marked as permanent", LEAVE: "left for 30 days" } as const;

export function UploadVehicles() {
  const [pending, start] = useTransition();
  const file = useRef<HTMLInputElement>(null);
  const upload = (f: File | undefined) => {
    if (!f) return;
    const form = new FormData();
    form.set("file", f);
    start(async () => {
      const res = await importInstalledVehiclesAction(form);
      if (!res.ok) return void toast.error((res.fieldErrors && Object.values(res.fieldErrors).flat()[0]) || res.error);
      const { added, updated, skipped } = res.data;
      toast.success(`${added} added, ${updated} updated.` + (skipped ? ` ${skipped} skipped: no number, or listed twice.` : ""));
    });
    if (file.current) file.current.value = "";
  };
  return (
    <>
      <input ref={file} type="file" accept=".xlsx" className="hidden" aria-label="Vehicle list" onChange={(e) => upload(e.target.files?.[0])} />
      <Button size="sm" onClick={() => file.current?.click()} disabled={pending}>
        {pending ? <Loader2 className="animate-spin" /> : <Upload />} Upload vehicle list
      </Button>
    </>
  );
}

export function IdleList({ rows, empty, canEdit }: { rows: IdleRow[]; empty: string; canEdit: boolean }) {
  const [picked, setPicked] = useState<string[]>([]);
  const [pending, start] = useTransition();
  const chosen = rows.filter((r) => picked.includes(r.id)).map((r) => r.id);
  const act = (decision: keyof typeof DONE) =>
    start(async () => {
      const res = await decideIdleVehiclesAction({ ids: chosen, decision });
      if (!res.ok) return void toast.error((res.fieldErrors && Object.values(res.fieldErrors).flat()[0]) || res.error);
      setPicked([]);
      toast.success(`${res.data.done} ${res.data.done === 1 ? "vehicle" : "vehicles"} ${DONE[decision]}.`);
    });
  return (
    <>
      {canEdit && rows.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 border-b px-3 py-2">
          <span className="text-muted-foreground mr-auto text-sm" aria-live="polite">
            {chosen.length ? `${chosen.length} ticked` : "Tick the vehicles, then choose what to do."}
          </span>
          <Button size="sm" disabled={!chosen.length || pending} onClick={() => act("REMOVE")}>
            {pending && <Loader2 className="animate-spin" />} Take device out
          </Button>
          <Button size="sm" variant="outline" disabled={!chosen.length || pending} onClick={() => act("PERMANENT")}>
            It is permanent
          </Button>
          <Button size="sm" variant="outline" disabled={!chosen.length || pending} onClick={() => act("LEAVE")}>
            Leave for now
          </Button>
        </div>
      )}
      <Table>
        <TableHeader>
          <TableRow>
            {canEdit && (
              <TableHead className="w-8">
                <Checkbox
                  aria-label="Tick all"
                  checked={rows.length > 0 && chosen.length === rows.length}
                  disabled={!rows.length}
                  onCheckedChange={(on) => setPicked(on === true ? rows.map((r) => r.id) : [])}
                />
              </TableHead>
            )}
            <TableHead>Vehicle</TableHead>
            <TableHead>No trip for</TableHead>
            <TableHead>Installed</TableHead>
            <TableHead className="hidden md:table-cell">Last online</TableHead>
            <TableHead className="hidden md:table-cell">Fleet</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.length === 0 && (
            <TableRow>
              <TableCell colSpan={canEdit ? 6 : 5} className="text-muted-foreground py-10 text-center whitespace-normal">
                {empty}
              </TableCell>
            </TableRow>
          )}
          {rows.map((r) => (
            <TableRow key={r.id}>
              {canEdit && (
                <TableCell>
                  <Checkbox
                    aria-label={`Tick ${r.vehicle}`}
                    checked={picked.includes(r.id)}
                    onCheckedChange={(on) => setPicked((p) => (on === true ? [...p, r.id] : p.filter((x) => x !== r.id)))}
                  />
                </TableCell>
              )}
              <TableCell>
                <p className="font-medium">{r.vehicle}</p>
                <p className="text-muted-foreground text-xs">Device {r.device}</p>
              </TableCell>
              <TableCell>
                <Badge
                  variant="outline"
                  className={
                    r.long
                      ? "border-red-500/40 bg-red-500/10 text-red-700 dark:text-red-300"
                      : "border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300"
                  }
                >
                  {r.idle}
                </Badge>
                <p className="text-muted-foreground mt-1 text-xs">{r.lastTrip}</p>
              </TableCell>
              <TableCell>
                <p>{r.installed}</p>
                <p className="text-muted-foreground text-xs">{r.installedAgo}</p>
              </TableCell>
              <TableCell className="hidden md:table-cell">{r.online}</TableCell>
              <TableCell className="hidden md:table-cell">{r.fleet}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </>
  );
}