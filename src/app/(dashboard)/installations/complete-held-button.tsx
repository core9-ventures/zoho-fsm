"use client";

import { CheckCircle2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { Button } from "@/components/ui/button";
import { completeHeldByOfficeAction } from "@/modules/installations/installations.actions";

/** Office button: completes a record that is on hold, with what is saved on it. */
export function CompleteHeldButton({
  id,
  vehicleNo,
  size = "sm",
}: {
  id: string;
  vehicleNo: string;
  size?: "sm" | "default";
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const name = vehicleNo || "this record";
  return (
    <span className="contents" onClick={(e) => e.stopPropagation()}>
      <Button type="button" variant="outline" size={size} onClick={() => setOpen(true)} title="Mark as completed">
        <CheckCircle2 />
        {size === "default" ? "Mark as completed" : <span className="sr-only">Mark {name} as completed</span>}
      </Button>
      <ConfirmDialog
        open={open}
        onOpenChange={setOpen}
        title={`Mark ${name} as completed?`}
        description="It leaves the technician's On hold section. What is saved on the record is used, so save any corrections first."
        confirmLabel="Mark as completed"
        onConfirm={async () => {
          const res = await completeHeldByOfficeAction(id);
          if (!res.ok) {
            toast.error(res.error);
            return false;
          }
          toast.success(`${name} is completed.`);
          router.refresh();
        }}
      />
    </span>
  );
}
