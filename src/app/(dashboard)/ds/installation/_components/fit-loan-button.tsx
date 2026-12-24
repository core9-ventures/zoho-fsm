"use client";

import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { fitLoanAction } from "@/modules/ds/devices/devices.actions";

/** Fits the Core9 device named when the vehicle's own device went for repair. */
export function FitLoanButton({ vid, oldSerial, newSerial }: { vid: string; oldSerial: string; newSerial: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <Button
      size="sm"
      variant="outline"
      disabled={pending}
      onClick={() =>
        start(async () => {
          const res = await fitLoanAction({ vid, oldSerial });
          if (!res.ok) {
            toast.error(res.error);
            return;
          }
          toast.success(`Core9 device ${newSerial} fitted on ${res.data.plate}`);
          router.refresh();
        })
      }
    >
      Fit {newSerial}
    </Button>
  );
}
