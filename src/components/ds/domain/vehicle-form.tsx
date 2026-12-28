"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Field, NativeSelect } from "@/components/forms/field";
import { DeleteVehicleButton } from "@/components/ds/domain/delete-vehicles";
import { ReasonDialog } from "@/components/ds/domain/reason-dialog";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { REGIONS } from "@/modules/ds/fleet/derive";
import { archiveVehicleAction, saveVehicleAction } from "@/modules/ds/vehicles/vehicles.actions";
import { CITIES, type VehicleInput } from "@/modules/ds/vehicles/vehicles.schema";

/** Add or edit a vehicle (legacy forms.js:241-261). */
export function VehicleForm({
  code,
  initial,
  transporters,
  fleetTypes,
  canArchive,
  archived,
  canDelete = false,
  fleetLocked = false,
}: {
  code: string | null;
  initial: VehicleInput;
  transporters: string[];
  /** Fleet types of this client. */
  fleetTypes: string[];
  canArchive: boolean;
  archived: boolean;
  /** Super Admin: delete the vehicle for good. */
  canDelete?: boolean;
  /** Only an admin moves a vehicle to another fleet. */
  fleetLocked?: boolean;
}) {
  const router = useRouter();
  const [d, setD] = useState<VehicleInput>(initial);
  const [errors, setErrors] = useState<Record<string, string[]>>({});
  const [pending, start] = useTransition();
  const set = (k: keyof VehicleInput, v: string) => setD((x) => ({ ...x, [k]: v }));
  const err = (k: string) => errors[`data.${k}`]?.[0];
  const text = (k: keyof VehicleInput, label: string, props: React.ComponentProps<typeof Input> = {}) => (
    <Field label={label} error={err(k)}>
      <Input value={(d[k] as string) ?? ""} onChange={(e) => set(k, e.target.value)} {...props} />
    </Field>
  );

  return (
    <Card>
      <CardContent className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {text("plate", "Plate number", { disabled: !!code, className: "font-mono uppercase" })}
          <Field label="Fleet type" hint={fleetLocked ? "Only an admin can change it" : undefined}>
            {fleetLocked ? (
              <Input value={d.fleet ?? ""} disabled />
            ) : (
              <NativeSelect value={d.fleet ?? ""} onChange={(e) => set("fleet", e.target.value)}>
                <option value="">—</option>
                {/* The fleet it is in now, when that is not one of the general types. */}
                {[...new Set([...(initial.fleet ? [initial.fleet] : []), ...fleetTypes])].map((f) => (
                  <option key={f}>{f}</option>
                ))}
              </NativeSelect>
            )}
          </Field>
          <Field label="Transporter">
            <Input
              list="transporters"
              value={d.transporter ?? ""}
              onChange={(e) => set("transporter", e.target.value)}
            />
            <datalist id="transporters">
              {transporters.map((t) => (
                <option key={t} value={t} />
              ))}
            </datalist>
          </Field>
          <Field label="City">
            <NativeSelect value={d.city ?? ""} onChange={(e) => set("city", e.target.value)}>
              <option value="">—</option>
              {CITIES.map((c) => (
                <option key={c}>{c}</option>
              ))}
            </NativeSelect>
          </Field>
          <Field label="Region *" hint="Required: pick one, or leave on “From city” if the city is chosen">
            <NativeSelect value={d.region ?? ""} onChange={(e) => set("region", e.target.value)}>
              <option value="">From city</option>
              {REGIONS.map((r) => (
                <option key={r}>{r}</option>
              ))}
            </NativeSelect>
          </Field>
          {text("vehicleType", "Vehicle type")}
          {text("make", "Make")}
          {text("model", "Model")}
          {text("year", "Year")}
        </div>
        <Field label="Remarks">
          <Textarea value={d.remarks ?? ""} onChange={(e) => set("remarks", e.target.value)} />
        </Field>
        {code && (
          <Field label="Reason for the change" hint="Saved in the audit trail">
            <Input value={d.reason ?? ""} onChange={(e) => set("reason", e.target.value)} />
          </Field>
        )}
        <div className="flex flex-wrap justify-end gap-2">
          {code && canDelete && <DeleteVehicleButton code={code} plate={d.plate} />}
          {code && canArchive && (
            <ReasonDialog
              trigger={
                <Button variant="ghost" className="mr-auto">
                  {archived ? "Restore vehicle" : "Archive vehicle"}
                </Button>
              }
              title={archived ? "Restore vehicle" : "Archive vehicle"}
              label="Reason"
              note={archived ? undefined : "The vehicle leaves every list, counter and report, and stays in history."}
              run={(r) => archiveVehicleAction(code, r, archived)}
              onDone={() => router.push(`/ds/fleet/${encodeURIComponent(code)}`)}
            />
          )}
          <Button
            disabled={pending}
            onClick={() =>
              start(async () => {
                const res = await saveVehicleAction(code, d);
                if (!res.ok) {
                  setErrors(res.fieldErrors ?? {});
                  toast.error(res.error);
                  return;
                }
                toast.success("Saved");
                router.push(`/ds/fleet/${encodeURIComponent(res.data.code)}`);
              })
            }
          >
            {pending && <Loader2 className="animate-spin" />} Save vehicle
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
