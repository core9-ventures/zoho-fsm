"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { deleteDeviceAction } from "@/modules/devices/devices.actions";

/** Removes one device from the stock (for example a row that was uploaded by mistake). */
export function DeleteDeviceButton({ id, deviceId }: { id: string; deviceId: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [pending, start] = useTransition();

  function confirm() {
    start(async () => {
      const res = await deleteDeviceAction(id);
      if (!res.ok) {
        toast.error(res.error);
        return;
      }
      toast.success(`${deviceId} removed from stock.`);
      setOpen(false);
      router.refresh();
    });
  }

  return (
    <>
      <Button type="button" variant="ghost" size="sm" aria-label={`Remove ${deviceId}`} onClick={() => setOpen(true)}>
        <Trash2 />
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Remove {deviceId} from stock?</DialogTitle>
            <DialogDescription>
              Technicians will no longer get its SIM, type and IMEI filled in. Installations that already used it are not
              changed.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setOpen(false)} disabled={pending}>
              Cancel
            </Button>
            <Button type="button" variant="destructive" onClick={confirm} disabled={pending}>
              {pending ? "Removing…" : "Remove"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
