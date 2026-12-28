"use client";

import { CheckCircle2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { Button } from "@/components/ui/button";
import { completeHeldByOfficeAction } from "@/modules/installations/installations.actions";

/**
 * Office button: completes a record that is on hold, with what is saved on it. `approve`: the technician completed it
 * again after the office put it on hold, and this is the office's confirmation.
 */
export function CompleteHeldButton({
  id,
  vehicleNo,
  size = "sm",
  approve = false,
}: {
  id: string;
  vehicleNo: string;
  size?: "sm" | "default";
  approve?: boolean;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const name = vehicleNo || "this record";
  return (
    <span className="contents" onClick={(e) => e.stopPropagation()}>
      {approve ? (
        <Button type="button" size={size} onClick={() => setOpen(true)}>
          <CheckCircle2 /> Approve
        </Button>
      ) : (
        <Button type="button" variant="outline" size={size} onClick={() => setOpen(true)} title="Mark as completed">
          <CheckCircle2 />
          {size === "default" ? "Mark as completed" : <span className="sr-only">Mark {name} as completed</span>}
        </Button>
      )}
      <ConfirmDialog
        open={open}
        onOpenChange={setOpen}
        title={approve ? `Approve ${name}?` : `Mark ${name} as completed?`}
        description={
          approve
            ? "Check that what you asked for is fixed. The record becomes completed, and the vehicle and device stock are updated."
            : "It leaves the technician's On hold section. What is saved on the record is used, so save any corrections first."
        }
        confirmLabel={approve ? "Approve" : "Mark as completed"}
        onConfirm={async () => {
          const res = await completeHeldByOfficeAction(id);
          if (!res.ok) {
            toast.error(res.error);
            return false;
          }
          toast.success(approve ? `${name} is approved and completed.` : `${name} is completed.`);
          router.refresh();
        }}
      />
    </span>
  );
}
