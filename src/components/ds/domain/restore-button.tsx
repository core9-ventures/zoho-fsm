"use client";

import { useRouter } from "next/navigation";
import { ReasonDialog } from "@/components/ds/domain/reason-dialog";
import { Button } from "@/components/ui/button";
import { restoreRecordAction } from "@/modules/ds/records/records.actions";
import { archiveVehicleAction } from "@/modules/ds/vehicles/vehicles.actions";

/** Bring an archived vehicle or record back (admins; a reason is kept in the activity log). */
export function RestoreButton({ kind, code }: { kind: "vehicle" | "record"; code: string }) {
  const router = useRouter();
  return (
    <ReasonDialog
      trigger={
        <Button size="sm" variant="outline">
          Restore
        </Button>
      }
      title={kind === "vehicle" ? "Restore vehicle" : "Restore record"}
      label="Reason"
      confirm="Restore"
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
