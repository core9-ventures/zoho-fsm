"use client";

import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { toast } from "sonner";
import { NativeSelect } from "@/components/forms/field";
import { cn } from "@/lib/ds/utils";
import { setCoilingAction, setHardwareAction } from "@/modules/ds/vehicles/vehicles.actions";

/** Hardware ticks on the vehicle page (legacy views.js:248 data-hwset). */
export function HardwareTicks({
  code,
  items,
  editable,
}: {
  code: string;
  items: { key: string; label: string; on: boolean }[];
  editable: boolean;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <div className="flex flex-wrap gap-2">
      {items.map((h) => (
        <label
          key={h.key}
          className={cn(
            "flex items-center gap-1.5 rounded-md border px-2 py-1 text-xs",
            h.on ? "border-emerald-600/40 bg-emerald-600/10" : "text-muted-foreground",
            editable && "cursor-pointer",
          )}
        >
          {editable ? (
            <input
              type="checkbox"
              checked={h.on}
              disabled={pending}
              onChange={(e) =>
                start(async () => {
                  const res = await setHardwareAction(code, h.key, e.target.checked);
                  if (!res.ok) toast.error(res.error);
                  router.refresh();
                })
              }
            />
          ) : (
            <span>{h.on ? "●" : "○"}</span>
          )}
          {h.label}
        </label>
      ))}
    </div>
  );
}

/** Back-camera coiling SOP select (legacy views.js:251 data-coil). */
export function CoilingSelect({ code, done }: { code: string; done: boolean }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <NativeSelect
      className="w-36"
      value={done ? "Yes" : "No"}
      disabled={pending}
      onChange={(e) =>
        start(async () => {
          const res = await setCoilingAction(code, e.target.value === "Yes");
          if (!res.ok) toast.error(res.error);
          else toast.success("Saved");
          router.refresh();
        })
      }
    >
      <option value="Yes">Completed</option>
      <option value="No">Pending</option>
    </NativeSelect>
  );
}
