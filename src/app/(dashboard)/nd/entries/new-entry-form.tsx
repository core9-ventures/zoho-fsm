"use client";

import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { Loader2, Send } from "lucide-react";
import { toast } from "sonner";
import { Field, NativeSelect } from "@/components/forms/field";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ND_ENTRY_FILES } from "@/modules/nd/nd.schema";
import type { NdSite, NdVehicle } from "@/modules/nd/nd.source";

type Errors = Partial<Record<"site" | "vehicleNo" | "bilty" | "other" | "note" | "form", string>>;

/**
 * The gate's request for a vehicle test: plant, vehicle (the transporter and device fill in from it), the Bilty photo
 * and a second file. Saving starts the test; the result also appears in the plant's Gate support chat.
 */
export function NewEntryForm({ sites, vehicles }: { sites: NdSite[]; vehicles: NdVehicle[] }) {
  const router = useRouter();
  const [site, setSite] = useState(sites.length === 1 ? sites[0].code : "");
  const [vehicleNo, setVehicleNo] = useState("");
  const [bilty, setBilty] = useState<File | null>(null);
  const [other, setOther] = useState<File | null>(null);
  const [note, setNote] = useState("");
  const [errors, setErrors] = useState<Errors>({});
  const [busy, setBusy] = useState(false);
  const [formKey, setFormKey] = useState(0);

  const choices = useMemo(() => vehicles.filter((v) => v.site === site), [vehicles, site]);
  const vehicle = choices.find((v) => v.vehicleNo === vehicleNo);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const next: Errors = {};
    if (!site) next.site = "Choose the plant.";
    if (!vehicleNo) next.vehicleNo = "Choose the vehicle.";
    if (!bilty) next.bilty = "Add the Bilty photo.";
    setErrors(next);
    if (Object.keys(next).length) return;
    setBusy(true);
    try {
      const body = new FormData();
      body.set("site", site);
      body.set("vehicleNo", vehicleNo);
      body.set("note", note);
      body.set("bilty", bilty!);
      if (other) body.set("other", other);
      const res = await fetch("/api/v1/nd/entries", { method: "POST", body });
      const json = (await res.json().catch(() => ({}))) as {
        success?: boolean;
        message?: string;
        data?: { id: string };
        errors?: Record<string, string[]>;
      };
      if (!res.ok || !json.success) {
        const fe = json.errors ?? {};
        setErrors({
          site: fe.site?.[0],
          vehicleNo: fe.vehicleNo?.[0],
          bilty: fe.bilty?.[0] ?? fe.file?.[0],
          note: fe.note?.[0],
          form: json.message ?? "The entry could not be saved.",
        });
        return;
      }
      toast.success(`${vehicleNo}: entry saved, the vehicle test has started.`);
      setVehicleNo("");
      setBilty(null);
      setOther(null);
      setNote("");
      setFormKey((k) => k + 1);
      // Clear the saved copy of the list, so the new entry is there without a reload (also when going back).
      router.refresh();
      router.push(`/nd/entries/${json.data!.id}`);
    } catch {
      setErrors({ form: "Could not reach the server. Check your connection and try again." });
    } finally {
      setBusy(false);
    }
  }

  return (
    <form key={formKey} onSubmit={submit} className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3" noValidate>
      <Field label="Plant" htmlFor="nd-site" error={errors.site}>
        <NativeSelect
          id="nd-site"
          value={site}
          onChange={(e) => {
            setSite(e.target.value);
            setVehicleNo("");
          }}
          disabled={sites.length === 1}
          aria-invalid={!!errors.site}
        >
          {sites.length !== 1 && <option value="">Choose the plant</option>}
          {sites.map((s) => (
            <option key={s.code} value={s.code}>
              {s.name}
            </option>
          ))}
        </NativeSelect>
      </Field>
      <Field label="Vehicle number" htmlFor="nd-vehicle" error={errors.vehicleNo}>
        <NativeSelect
          id="nd-vehicle"
          value={vehicleNo}
          onChange={(e) => setVehicleNo(e.target.value)}
          disabled={!site}
          aria-invalid={!!errors.vehicleNo}
        >
          <option value="">
            {!site ? "Choose the plant first" : choices.length ? "Choose the vehicle" : "No open trips at this plant"}
          </option>
          {choices.map((v) => (
            <option key={v.vehicleNo} value={v.vehicleNo}>
              {v.vehicleNo}
            </option>
          ))}
        </NativeSelect>
      </Field>
      <Field
        label="Transporter · device"
        hint={
          vehicle?.trip
            ? `Trip ${vehicle.trip.poNo ? `PO ${vehicle.trip.poNo}` : `#${vehicle.trip.id}`}${vehicle.trip.status ? ` · ${vehicle.trip.status}` : ""}`
            : "Filled in from the vehicle."
        }
      >
        <Input value={vehicle ? `${vehicle.transporter} · ${vehicle.deviceId}` : ""} placeholder="—" readOnly />
      </Field>
      <Field label={ND_ENTRY_FILES.BILTY} htmlFor="nd-bilty" error={errors.bilty}>
        <Input
          id="nd-bilty"
          type="file"
          accept="image/*,application/pdf"
          capture="environment"
          onChange={(e) => setBilty(e.target.files?.[0] ?? null)}
          aria-invalid={!!errors.bilty}
        />
      </Field>
      <Field label={ND_ENTRY_FILES.OTHER} htmlFor="nd-other" error={errors.other} hint="Optional.">
        <Input id="nd-other" type="file" accept="image/*,application/pdf" onChange={(e) => setOther(e.target.files?.[0] ?? null)} />
      </Field>
      <Field label="Note" htmlFor="nd-note" error={errors.note} hint="Optional, for example the trip or the driver's request.">
        <Input id="nd-note" value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} />
      </Field>
      <div className="flex flex-wrap items-center gap-3 sm:col-span-2 lg:col-span-3">
        <Button type="submit" disabled={busy}>
          {busy ? <Loader2 className="animate-spin" /> : <Send />} Submit and start test
        </Button>
        <p className="text-muted-foreground text-xs">Ask the driver to press the DSM test alert and the Forward Collision test alert.</p>
        {errors.form && (
          <p role="alert" className="text-destructive w-full text-sm">
            {errors.form}
          </p>
        )}
      </div>
    </form>
  );
}
