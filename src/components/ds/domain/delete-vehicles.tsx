"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Loader2, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { deletePreviewAction, deleteVehiclesAction } from "@/modules/ds/vehicles/vehicles.actions";
import { parsePlates } from "@/modules/ds/vehicles/vehicles.rules";

type Preview = {
  vehicles: {
    code: string;
    plate: string;
    fleet: string | null;
    transporter: string | null;
    jobs: number;
    devices: string[];
    billed: boolean;
  }[];
  missing: string[];
};

/** Vehicles deleted per call, so a long list shows progress and no call runs too long. */
const CHUNK = 25;

function WithDevices({ on, set }: { on: boolean; set: (v: boolean) => void }) {
  return (
    <label className="flex items-start gap-2 text-sm">
      <Checkbox checked={on} onCheckedChange={(v) => set(v === true)} className="mt-0.5" />
      <span>
        Also delete the devices fitted on them
        <span className="text-muted-foreground block text-xs">
          Untick to keep the devices: they are taken off the vehicle as “Removed” and can be fitted again.
        </span>
      </span>
    </label>
  );
}

/** Delete one vehicle from its edit page. */
export function DeleteVehicleButton({ code, plate }: { code: string; plate: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [withDevices, setWithDevices] = useState(true);
  const [pending, start] = useTransition();
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="ghost" className="text-red-600 hover:text-red-600">
          <Trash2 /> Delete vehicle
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Delete {plate}</DialogTitle>
          <DialogDescription>
            Deleted for good: the vehicle and its jobs leave every list, counter, report and the Archived tab. Only the
            activity log keeps a note. The plate can be added again later.
          </DialogDescription>
        </DialogHeader>
        <WithDevices on={withDevices} set={setWithDevices} />
        <label className="space-y-1.5 text-sm">
          <span>Reason</span>
          <Textarea
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="Required — saved in the activity log"
          />
        </label>
        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)}>
            Cancel
          </Button>
          <Button
            variant="destructive"
            disabled={pending || reason.trim().length < 4}
            onClick={() =>
              start(async () => {
                const res = await deleteVehiclesAction([code], reason.trim(), withDevices);
                if (!res.ok) return void toast.error(res.error);
                if (res.data.failed.length) return void toast.error(res.data.failed[0]!.error);
                toast.success(`${plate} deleted`);
                router.push("/ds/fleet");
              })
            }
          >
            {pending && <Loader2 className="animate-spin" />} Delete for good
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Admin › Delete: paste plates, check what they take with them, then delete them all. */
export function BulkDeleteVehicles({ clientName }: { clientName: string }) {
  const router = useRouter();
  const [text, setText] = useState("");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [reason, setReason] = useState("");
  const [withDevices, setWithDevices] = useState(true);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [failed, setFailed] = useState<{ code: string; error: string }[]>([]);
  const [pending, start] = useTransition();

  const deletable = preview?.vehicles.filter((v) => !v.billed) ?? [];
  const devices = deletable.reduce((n, v) => n + v.devices.length, 0);

  const check = () =>
    start(async () => {
      const codes = parsePlates(text);
      if (!codes.length) return void toast.error("Paste at least one plate number");
      const res = await deletePreviewAction(codes);
      if (!res.ok) return void toast.error(res.error);
      setPreview(res.data);
      setFailed([]);
    });

  const run = () =>
    start(async () => {
      const codes = deletable.map((v) => v.code);
      const bad: { code: string; error: string }[] = [];
      setProgress({ done: 0, total: codes.length });
      for (let i = 0; i < codes.length; i += CHUNK) {
        const res = await deleteVehiclesAction(codes.slice(i, i + CHUNK), reason.trim(), withDevices);
        if (!res.ok) {
          toast.error(res.error);
          break;
        }
        bad.push(...res.data.failed);
        setProgress({ done: Math.min(i + CHUNK, codes.length), total: codes.length });
      }
      setFailed(bad);
      toast.success(`Deleted ${codes.length - bad.length} vehicles`);
      setPreview(null);
      setText("");
      setReason("");
      setProgress(null);
      router.refresh();
    });

  return (
    <div className="space-y-4">
      <p className="text-muted-foreground text-sm">
        Deletes vehicles of <b>{clientName}</b> for good, with their jobs. Paste the plate numbers, one per line (a
        column copied from Excel works), then press Check.
      </p>
      <Textarea
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          setPreview(null);
        }}
        rows={6}
        className="font-mono"
        placeholder={"COR-2643\nC-2054\n…"}
      />
      <Button variant="outline" disabled={pending || !text.trim()} onClick={check}>
        {pending && !progress && <Loader2 className="animate-spin" />} Check
      </Button>

      {preview && (
        <div className="space-y-4">
          <p className="text-sm">
            <b>{deletable.length}</b> to delete, with {devices} fitted device{devices === 1 ? "" : "s"}
            {preview.vehicles.length - deletable.length > 0 &&
              ` · ${preview.vehicles.length - deletable.length} kept (jobs on an invoice)`}
            {preview.missing.length > 0 && ` · ${preview.missing.length} not found`}
          </p>
          <div className="max-h-80 overflow-auto rounded-lg border">
            <Table>
              <TableHeader>
                <TableRow>
                  {["Vehicle", "Fleet", "Transporter", "Jobs", "Devices fitted", ""].map((h) => (
                    <TableHead key={h}>{h}</TableHead>
                  ))}
                </TableRow>
              </TableHeader>
              <TableBody>
                {preview.vehicles.map((v) => (
                  <TableRow key={v.code}>
                    <TableCell className="font-mono">{v.plate}</TableCell>
                    <TableCell>{v.fleet || "—"}</TableCell>
                    <TableCell>{v.transporter || "—"}</TableCell>
                    <TableCell>{v.jobs}</TableCell>
                    <TableCell className="font-mono">{v.devices.join(", ") || "—"}</TableCell>
                    <TableCell className={v.billed ? "text-amber-600" : ""}>
                      {v.billed ? "Kept: jobs on an invoice" : "Delete"}
                    </TableCell>
                  </TableRow>
                ))}
                {preview.missing.map((c) => (
                  <TableRow key={c}>
                    <TableCell className="font-mono">{c}</TableCell>
                    <TableCell colSpan={4} className="text-muted-foreground">
                      Not in {clientName}
                    </TableCell>
                    <TableCell className="text-muted-foreground">Skipped</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
          {deletable.length > 0 && (
            <>
              <WithDevices on={withDevices} set={setWithDevices} />
              <label className="block space-y-1.5 text-sm">
                <span>Reason</span>
                <Textarea
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder="Required — saved in the activity log"
                />
              </label>
              <Button
                variant="destructive"
                disabled={pending || reason.trim().length < 4}
                onClick={() => {
                  if (window.confirm(`Delete ${deletable.length} vehicles for good? This cannot be undone.`)) run();
                }}
              >
                {pending && <Loader2 className="animate-spin" />}
                {progress
                  ? `Deleting… ${progress.done} of ${progress.total}`
                  : `Delete ${deletable.length} vehicle${deletable.length === 1 ? "" : "s"} for good`}
              </Button>
            </>
          )}
        </div>
      )}

      {failed.length > 0 && (
        <div className="rounded-lg border border-red-300 p-3 text-sm">
          <p className="font-medium">Not deleted</p>
          {failed.map((f) => (
            <p key={f.code}>
              <span className="font-mono">{f.code}</span>: {f.error}
            </p>
          ))}
        </div>
      )}
    </div>
  );
}
