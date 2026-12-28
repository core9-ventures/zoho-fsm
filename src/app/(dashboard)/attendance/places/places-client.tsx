"use client";

import { MapPin, Pencil, Plus, Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { Field } from "@/components/forms/field";
import { PickerMap } from "@/components/maps";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { removePlaceAction, savePlaceAction } from "@/modules/attendance/attendance.actions";
import { DEFAULT_RADIUS_M, JOB_RADIUS_M, type PlaceRow } from "@/modules/attendance/attendance.schema";

type Person = { id: string; name: string };
type Draft = { id?: string; name: string; pin: { lat: number; lng: number } | null; radius: string; technicianIds: string[] };
const NEW: Draft = { name: "", pin: null, radius: String(DEFAULT_RADIUS_M), technicianIds: [] };
/** Where the map opens until a pin is dropped (Lahore). */
const CENTER = { lat: 31.5204, lng: 74.3587 };

export function PlacesClient({ places, team }: { places: PlaceRow[]; team: Person[] }) {
  const router = useRouter();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [errors, setErrors] = useState<Record<string, string[] | undefined>>({});
  const [busy, setBusy] = useState(false);
  const [removing, setRemoving] = useState<PlaceRow | null>(null);
  const nameOf = new Map(team.map((t) => [t.id, t.name]));

  const open = (d: Draft) => {
    setErrors({});
    setDraft(d);
  };
  const change = (next: Partial<Draft>) => setDraft((d) => d && { ...d, ...next });
  const save = async () => {
    if (!draft) return;
    if (!draft.pin) return setErrors({ lat: ["Put a pin on the map."] });
    setBusy(true);
    const res = await savePlaceAction({ id: draft.id, name: draft.name, lat: draft.pin.lat, lng: draft.pin.lng, radiusM: Number(draft.radius), technicianIds: draft.technicianIds });
    setBusy(false);
    if (!res.ok) {
      setErrors(res.fieldErrors ?? {});
      return void toast.error(res.error);
    }
    toast.success("Work place saved.");
    setDraft(null);
    router.refresh();
  };

  return (
    <div className="mx-auto max-w-6xl space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Work places</h1>
          <p className="text-muted-foreground max-w-2xl text-sm">
            A technician can start only at a place on their list. One person can have several. Their jobs count by themselves, within {JOB_RADIUS_M} m of the job&apos;s map pin.
          </p>
        </div>
        <Button onClick={() => open(NEW)}>
          <Plus /> Add a place
        </Button>
      </div>

      {places.length === 0 && <p className="text-muted-foreground rounded-lg border border-dashed p-10 text-center text-sm">No work place yet. Add the office, depot or plant where your technicians report.</p>}
      <div className="grid gap-3 md:grid-cols-2">
        {places.map((p) => (
          <Card key={p.id}>
            <CardContent className="flex items-start gap-3">
              <MapPin className="text-primary mt-0.5 size-5 shrink-0" />
              <div className="min-w-0 flex-1">
                <p className="font-medium">{p.name}</p>
                <p className="text-muted-foreground text-xs">Within {p.radiusM.toLocaleString()} m of the pin</p>
                <p className="mt-2 text-sm">{p.technicianIds.map((t) => nameOf.get(t)).filter(Boolean).join(", ") || <span className="text-amber-600">Nobody works here yet</span>}</p>
              </div>
              <Button size="icon" variant="ghost" aria-label={`Edit ${p.name}`} onClick={() => open({ id: p.id, name: p.name, pin: { lat: p.lat, lng: p.lng }, radius: String(p.radiusM), technicianIds: p.technicianIds })}>
                <Pencil />
              </Button>
              <Button size="icon" variant="ghost" aria-label={`Remove ${p.name}`} onClick={() => setRemoving(p)}>
                <Trash2 />
              </Button>
            </CardContent>
          </Card>
        ))}
      </div>

      <Dialog open={!!draft} onOpenChange={(o) => !o && !busy && setDraft(null)}>
        <DialogContent className="max-h-[92svh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>{draft?.id ? "Edit work place" : "Add a work place"}</DialogTitle>
            <DialogDescription>Tap the map to put the pin on the place, then drag it to the exact spot.</DialogDescription>
          </DialogHeader>
          {draft && (
            <>
              <div className="grid gap-3 sm:grid-cols-[1fr_12rem]">
                <Field label="Name" htmlFor="place-name" error={errors.name?.[0]}>
                  <Input id="place-name" placeholder="e.g. Lahore office" value={draft.name} onChange={(e) => change({ name: e.target.value })} />
                </Field>
                <Field label="Allowed distance (metres)" htmlFor="place-radius" error={errors.radiusM?.[0]}>
                  <Input id="place-radius" type="number" min={50} max={20000} value={draft.radius} onChange={(e) => change({ radius: e.target.value })} />
                </Field>
              </div>
              <div className="isolate h-64">
                <PickerMap value={draft.pin} onChange={(pin) => change({ pin })} fallbackCenter={CENTER} />
              </div>
              {errors.lat && <p className="text-destructive text-sm">{errors.lat[0]}</p>}
              <fieldset>
                <legend className="mb-1.5 text-sm font-medium">Who works here</legend>
                <div className="grid max-h-44 gap-x-4 overflow-y-auto rounded-md border p-2 sm:grid-cols-2">
                  {team.length === 0 && <p className="text-muted-foreground p-2 text-sm">No technicians yet.</p>}
                  {team.map((t) => (
                    <label key={t.id} className="flex items-center gap-2 px-1 py-1.5 text-sm">
                      <Checkbox
                        checked={draft.technicianIds.includes(t.id)}
                        onCheckedChange={(on) => change({ technicianIds: on ? [...draft.technicianIds, t.id] : draft.technicianIds.filter((x) => x !== t.id) })}
                      />
                      {t.name}
                    </label>
                  ))}
                </div>
              </fieldset>
            </>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setDraft(null)} disabled={busy}>
              Cancel
            </Button>
            <Button onClick={save} disabled={busy}>
              Save place
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <ConfirmDialog
        open={!!removing}
        onOpenChange={(o) => !o && setRemoving(null)}
        title={`Remove ${removing?.name}?`}
        description="Technicians can no longer start here. Attendance already marked here stays."
        confirmLabel="Remove"
        destructive
        onConfirm={async () => {
          const res = await removePlaceAction(removing!.id);
          if (!res.ok) {
            toast.error(res.error);
            return false;
          }
          router.refresh();
        }}
      />
    </div>
  );
}
