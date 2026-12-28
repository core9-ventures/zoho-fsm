"use client";

import { useRouter } from "next/navigation";
import { ReasonDialog } from "@/components/ds/domain/reason-dialog";
import { Button } from "@/components/ui/button";
import { restoreRecordAction } from "@/modules/ds/records/records.actions";
import { archiveVehicleAction } from "@/modules/ds/vehicles/vehicles.actions";

/** Take a vehicle out of the counters and keep its records (admins; a reason is kept in the activity log). */
export function RemoveVehicleButton({ code, plate, devices }: { code: string; plate: string; devices: string[] }) {
  const router = useRouter();
  return (
    <ReasonDialog
      trigger={
        <Button size="sm" variant="outline">
          Remove
        </Button>
      }
      title={`Remove ${plate}`}
      label="Reason"
      confirm="Remove vehicle"
      note={`It leaves every vehicle list and counter. Its records and pictures are kept, and you can bring it back any time.${
        devices.length ? ` Device ${devices.join(", ")} still shows as installed on it. If it was taken out, log a device removal first.` : ""
      }`}
      run={async (reason) => {
        const res = await archiveVehicleAction(code, reason);
        if (res.ok) router.refresh();
        return res;
      }}
    />
  );
}

/** Bring an archived vehicle or record back (admins; a reason is kept in the activity log). */
export function RestoreButton({ kind, code }: { kind: "vehicle" | "record"; code: string }) {
  const router = useRouter();
  return (
    <ReasonDialog
      trigger={
        <Button size="sm" variant="outline">
          {kind === "vehicle" ? "Bring back" : "Restore"}
        </Button>
      }
      title={kind === "vehicle" ? "Bring the vehicle back" : "Restore record"}
      label="Reason"
      confirm={kind === "vehicle" ? "Bring back" : "Restore"}
      note={
        kind === "vehicle"
          ? "The vehicle comes back into the fleet, counters and reports."
          : "The record comes back into lists, counts and reports."
      }
      run={async (reason) => {
        const res =
          kind === "vehicle"
            ? await archiveVehicleAction(code, reason, true)
            : await restoreRecordAction(code, reason);
        if (res.ok) router.refresh();
        return res;
      }}
    />
  );
}
