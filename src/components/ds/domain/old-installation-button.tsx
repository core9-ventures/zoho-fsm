"use client";

import { History, Loader2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { Field, NativeSelect } from "@/components/forms/field";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { INSTALL_TYPES } from "@/modules/ds/fleet/derive";
import { plateKey, plateKeys } from "@/modules/ds/pictures/old-pictures.rules";
import { addOldInstallationAction } from "@/modules/ds/records/records.actions";

const EMPTY = { plate: "", type: INSTALL_TYPES[0], date: "", device: "", newDevice: "", techName: "", notes: "" };
const PHOTOS = ["Before", "After", "Delivery challan"] as const;

/** An installation done before this app: it goes into the history only, so the device fitted today stays as it is. */
export function OldInstallationButton({ vehicles, vehicle, photos }: { vehicles: { id: string; plate: string }[]; vehicle?: { id: string; plate: string }; photos: boolean }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [f, setF] = useState({ ...EMPTY, plate: vehicle?.plate ?? "" });
  const [files, setFiles] = useState<Record<string, File[]>>({});
  const [errors, setErrors] = useState<Record<string, string[]>>({});
  const set = (k: keyof typeof EMPTY) => (e: { target: { value: string } }) => setF((x) => ({ ...x, [k]: e.target.value }));
  const swap = f.type === "Device Replacement";

  async function save() {
    const vid = vehicle?.id ?? plateKeys(vehicles).get(plateKey(f.plate));
    if (!vid) return setErrors({ vid: ["Choose a vehicle of this client"] });
    setPending(true);
    setErrors({});
    try {
      const { type, date, device, techName, notes } = f;
      const res = await addOldInstallationAction({ vid, type, date, device, techName, notes, newDevice: swap ? f.newDevice : "" });
      if (!res.ok) {
        setErrors(res.fieldErrors ?? {});
        return void toast.error(res.error);
      }
      let lost = 0;
      for (const [category, list] of Object.entries(files))
        for (const file of list) {
          const form = new FormData();
          form.set("file", file);
          form.set("category", category);
          const sent = await fetch(`/api/v1/ds/records/${encodeURIComponent(res.data.code)}/evidence`, { method: "POST", body: form, headers: { "x-requested-with": "portal" } }).catch(() => null);
          if (!sent?.ok) lost++;
        }
      const see = { action: { label: "Open it", onClick: () => router.push(`/ds/records/${encodeURIComponent(res.data.code)}`) } };
      if (lost) toast.error(`Saved, but ${lost} picture${lost === 1 ? " was" : "s were"} not uploaded. Add them on the vehicle's Pictures tab.`, see);
      else toast.success("Old installation saved", see);
      setOpen(false);
      setF({ ...EMPTY, plate: vehicle?.plate ?? "" });
      setFiles({});
      router.refresh();
    } catch {
      toast.error("No connection. Look at the vehicle's Overall life before you try again.");
    } finally {
      setPending(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(o) => !pending && setOpen(o)}>
      <DialogTrigger asChild>
        <Button variant="outline" size={vehicle ? "sm" : "default"}>
          <History aria-hidden /> Add old installation
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Add old installation</DialogTitle>
          <DialogDescription>It goes into the history. The device fitted today does not change, and it is not billed.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Vehicle" htmlFor="oi-vehicle" error={errors.vid?.[0]}>
            <Input id="oi-vehicle" list="oi-plates" value={f.plate} onChange={set("plate")} disabled={!!vehicle} placeholder="Vehicle number" />
            {!vehicle && (
              <datalist id="oi-plates">
                {vehicles.map((v) => (
                  <option key={v.id} value={v.plate} />
                ))}
              </datalist>
            )}
          </Field>
          <Field label="What was done" htmlFor="oi-type" error={errors.type?.[0]}>
            <NativeSelect id="oi-type" value={f.type} onChange={set("type")}>
              {INSTALL_TYPES.map((t) => (
                <option key={t}>{t}</option>
              ))}
            </NativeSelect>
          </Field>
          <Field label="Date" htmlFor="oi-date" error={errors.date?.[0]}>
            <Input id="oi-date" type="date" value={f.date} onChange={set("date")} />
          </Field>
          <Field label="Technician" htmlFor="oi-tech" error={errors.techName?.[0]}>
            <Input id="oi-tech" value={f.techName} onChange={set("techName")} placeholder="If known" />
          </Field>
          <Field label={swap ? "Device taken out" : "Device number"} htmlFor="oi-device" error={errors.device?.[0]}>
            <Input id="oi-device" value={f.device} onChange={set("device")} />
          </Field>
          {swap && (
            <Field label="Device put in" htmlFor="oi-new" error={errors.newDevice?.[0]}>
              <Input id="oi-new" value={f.newDevice} onChange={set("newDevice")} />
            </Field>
          )}
          <Field label="Notes" htmlFor="oi-notes" className="sm:col-span-2" error={errors.notes?.[0]}>
            <Textarea id="oi-notes" value={f.notes} onChange={set("notes")} rows={2} />
          </Field>
          {photos &&
            PHOTOS.map((p) => (
              <Field key={p} label={`${p} pictures`} htmlFor={`oi-${p}`}>
                <Input id={`oi-${p}`} type="file" accept="image/*" multiple onChange={(e) => setFiles((x) => ({ ...x, [p]: Array.from(e.target.files ?? []) }))} />
              </Field>
            ))}
        </div>
        <DialogFooter>
          <Button variant="outline" disabled={pending} onClick={() => setOpen(false)}>
            Cancel
          </Button>
          <Button disabled={pending || !f.plate || !f.date || !f.device || (swap && !f.newDevice)} onClick={() => void save()}>
            {pending && <Loader2 className="animate-spin" />} Save old installation
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
