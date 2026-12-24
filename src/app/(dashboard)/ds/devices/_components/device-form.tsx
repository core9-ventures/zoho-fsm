"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Field, NativeSelect } from "@/components/forms/field";
import { ReasonDialog } from "@/components/ds/domain/reason-dialog";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { STAGES } from "@/modules/ds/fleet/derive";
import { archiveDeviceAction, saveDeviceAction } from "@/modules/ds/devices/devices.actions";
import { DEVICE_TYPES, type DeviceInput } from "@/modules/ds/devices/devices.schema";

/** Register or edit a device (legacy forms.js:262-279). The stage of an existing device changes only through moves. */
export function DeviceForm({
  serial,
  initial,
  ownership,
  canArchive,
}: {
  serial: string | null;
  initial: DeviceInput;
  /** Ownership choices of this client. */
  ownership: string[];
  canArchive: boolean;
}) {
  const router = useRouter();
  const [d, setD] = useState<DeviceInput>(initial);
  const [errors, setErrors] = useState<Record<string, string[]>>({});
  const [pending, start] = useTransition();
  const set = (k: keyof DeviceInput, v: string) => setD((x) => ({ ...x, [k]: v }));
  const err = (k: string) => errors[`data.${k}`]?.[0];
  const text = (k: keyof DeviceInput, label: string, props: React.ComponentProps<typeof Input> = {}) => (
    <Field label={label} error={err(k)}>
      <Input value={(d[k] as string) ?? ""} onChange={(e) => set(k, e.target.value)} {...props} />
    </Field>
  );
  return (
    <Card>
      <CardContent className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {text("serial", "Serial number", { disabled: !!serial, className: "font-mono" })}
          <Field label="Type">
            <NativeSelect value={d.type} onChange={(e) => set("type", e.target.value)}>
              {DEVICE_TYPES.map((t) => (
                <option key={t}>{t}</option>
              ))}
            </NativeSelect>
          </Field>
          {text("model", "Model")}
          <Field label="Ownership">
            <NativeSelect value={d.ownership ?? ""} onChange={(e) => set("ownership", e.target.value)}>
              <option value="">Not recorded</option>
              {ownership.map((o) => (
                <option key={o}>{o}</option>
              ))}
            </NativeSelect>
          </Field>
          {!serial && (
            <Field label="Stage">
              <NativeSelect value={d.stage} onChange={(e) => set("stage", e.target.value)}>
                {STAGES.filter((s) => s !== "Installed").map((s) => (
                  <option key={s}>{s}</option>
                ))}
              </NativeSelect>
            </Field>
          )}
          {text("location", "Location")}
          {text("store", "Store")}
          {text("supplier", "Supplier")}
          {text("imei", "IMEI", { className: "font-mono" })}
          {text("sim", "SIM", { className: "font-mono" })}
          {text("purchaseDate", "Purchase date", { type: "date" })}
          {text("warrantyUntil", "Warranty until", { type: "date" })}
        </div>
        <Field label="Notes">
          <Textarea value={d.notes ?? ""} onChange={(e) => set("notes", e.target.value)} />
        </Field>
        {serial && (
          <Field label="Reason for the change" hint="Saved in the audit trail">
            <Input value={d.reason ?? ""} onChange={(e) => set("reason", e.target.value)} />
          </Field>
        )}
        <div className="flex flex-wrap justify-end gap-2">
          {serial && canArchive && (
            <ReasonDialog
              trigger={
                <Button variant="ghost" className="mr-auto">
                  Archive device
                </Button>
              }
              title="Archive device"
              label="Reason"
              run={(r) => archiveDeviceAction(serial, r)}
              onDone={() => router.push("/ds/devices")}
            />
          )}
          <Button
            disabled={pending}
            onClick={() =>
              start(async () => {
                const res = await saveDeviceAction(serial, d);
                if (!res.ok) {
                  setErrors(res.fieldErrors ?? {});
                  toast.error(res.error);
                  return;
                }
                toast.success("Saved");
                router.push(`/ds/devices/${encodeURIComponent(res.data.serial)}`);
              })
            }
          >
            {pending && <Loader2 className="animate-spin" />} Save device
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
