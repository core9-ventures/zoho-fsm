"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { Input } from "@/components/ui/input";
import { repairTickAction, repairUntickAction } from "@/modules/ds/devices/devices.actions";

export type ChecklistStep = {
  key: string;
  label: string;
  done: boolean;
  /** "Aamir · 12 Dec, 10:54", already formatted on the server. */
  note: string;
  canTick: boolean;
  canUntick: boolean;
};

/** The repair checklist of one device: tick a box to move it on; the last ticked box is its stage. */
export function RepairChecklist({
  serial,
  steps,
  canEdit,
}: {
  serial: string;
  steps: ChecklistStep[];
  canEdit: boolean;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [vendor, setVendor] = useState("");
  const run = (fn: () => ReturnType<typeof repairTickAction>) =>
    start(async () => {
      const res = await fn();
      if (!res.ok) toast.error(res.error);
      router.refresh();
    });
  return (
    <ul className="space-y-2 text-sm">
      {steps.map((s) => (
        <li key={s.key} className="flex flex-wrap items-center gap-3">
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={s.done}
              disabled={!canEdit || pending || !(s.canTick || s.canUntick)}
              onChange={() =>
                run(() =>
                  s.done ? repairUntickAction(serial) : repairTickAction({ serial, step: s.key as never, vendor }),
                )
              }
            />
            <span className={s.done ? "font-medium" : s.canTick ? "" : "text-muted-foreground"}>{s.label}</span>
          </label>
          {s.key === "sent" && s.canTick && (
            <Input
              value={vendor}
              onChange={(e) => setVendor(e.target.value)}
              placeholder="Repair vendor (optional)"
              className="h-8 w-56"
            />
          )}
          {s.done && s.note && <span className="text-muted-foreground text-xs">{s.note}</span>}
        </li>
      ))}
    </ul>
  );
}
