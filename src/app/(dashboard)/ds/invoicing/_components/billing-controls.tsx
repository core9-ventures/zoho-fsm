"use client";

import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { Stamp, Undo2, Upload } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { markBilledAction, uploadChallanAction } from "@/modules/ds/dnotes/dnotes.actions";
import type { BillingAct } from "@/modules/ds/dnotes/dnotes.rules";

/** Attach the delivery challan of one vehicle (a picture or a photo from the phone). */
export function ChallanUpload({ record, plate }: { record: string; plate: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <label className="hover:bg-accent inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-md border px-2.5 text-xs">
      <Upload className="size-3.5" /> {pending ? "Uploading…" : "Upload challan"}
      <input
        type="file"
        accept="image/*"
        className="hidden"
        aria-label={`Upload the delivery challan of ${plate}`}
        disabled={pending}
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (!file) return;
          const fd = new FormData();
          fd.append("file", file);
          fd.append("record", record);
          start(async () => {
            const res = await uploadChallanAction(fd);
            if (!res.ok) toast.error(res.error);
            else toast.success(`Challan attached to ${plate}`);
            router.refresh();
          });
        }}
      />
    </label>
  );
}

/** "Mark as billed" stamps the listed vehicles of the quarter with today's date; "Undo" takes the stamps off again. */
export function MarkBilled({
  act,
  q,
  label,
  open,
  missing,
  stamped,
}: {
  act: BillingAct;
  q: string;
  label: string;
  open: number;
  missing: number;
  stamped: number;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const run = (on: boolean) => {
    const text = on
      ? `Mark ${open} vehicle${open === 1 ? "" : "s"} of ${label} as billed today?${missing ? `\n\n${missing} of them still have no delivery challan.` : ""}\n\nA vehicle marked as billed is not claimed again for this quarter.`
      : `Take the billed stamp off every vehicle of ${label} in this list?`;
    if (!window.confirm(text)) return;
    start(async () => {
      const res = await markBilledAction(act, q, on);
      if (!res.ok) toast.error(res.error);
      else toast.success(on ? `${res.data.count} marked as billed` : "Billed stamps removed");
      router.refresh();
    });
  };
  return (
    <div className="flex flex-wrap gap-2">
      <Button variant="outline" disabled={pending || !open} onClick={() => run(true)}>
        <Stamp /> Mark as billed{open ? ` (${open})` : ""}
      </Button>
      {stamped > 0 && (
        <Button variant="ghost" disabled={pending} onClick={() => run(false)}>
          <Undo2 /> Undo stamps
        </Button>
      )}
    </div>
  );
}
