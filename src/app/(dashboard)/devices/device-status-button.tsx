"use client";

import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { setDeviceStatusAction } from "@/modules/devices/devices.actions";

/** The office marks a device faulty, or puts a faulty device back in stock. An installed device is changed by an uninstallation. */
export function DeviceStatusButton({ id, deviceId, status }: { id: string; deviceId: string; status: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  if (status !== "FREE" && status !== "FAULTY" && status !== "USED") return null;
  const next = status === "FAULTY" ? "FREE" : "FAULTY";

  function change() {
    start(async () => {
      const res = await setDeviceStatusAction(id, next);
      if (!res.ok) {
        toast.error(res.error);
        return;
      }
      toast.success(next === "FAULTY" ? `${deviceId} marked faulty.` : `${deviceId} is back in stock.`);
      router.refresh();
    });
  }

  return (
    <Button type="button" variant="ghost" size="sm" onClick={change} disabled={pending}>
      {next === "FAULTY" ? "Mark faulty" : "Back in stock"}
    </Button>
  );
}
