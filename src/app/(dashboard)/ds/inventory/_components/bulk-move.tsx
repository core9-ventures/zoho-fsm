"use client";

import { useRouter } from "next/navigation";
import { createContext, useContext, useState, useTransition } from "react";
import { toast } from "sonner";
import { NativeSelect } from "@/components/forms/field";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { STAGES } from "@/modules/ds/fleet/derive";
import { moveDevicesAction } from "@/modules/ds/devices/devices.actions";

type Ctx = {
  sel: Set<string>;
  toggle: (s: string, on: boolean) => void;
  setAll: (serials: string[], on: boolean) => void;
};
const SelCtx = createContext<Ctx | null>(null);

/** Selection + bulk move bar for Inventory (legacy views.js:138-140, forms.js:282-292). */
export function BulkMove({ children, enabled }: { children: React.ReactNode; enabled: boolean }) {
  const router = useRouter();
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [to, setTo] = useState("Available");
  const [reason, setReason] = useState("");
  const [vendor, setVendor] = useState("");
  const [replacement, setReplacement] = useState("");
  const [pending, start] = useTransition();
  const swap = (to === "Under Repair" || to === "Awaiting Repair") && sel.size === 1 && !!replacement;
  const ctx: Ctx = {
    sel,
    toggle: (s, on) =>
      setSel((x) => {
        const n = new Set(x);
        if (on) n.add(s);
        else n.delete(s);
        return n;
      }),
    setAll: (serials, on) =>
      setSel((x) => {
        const n = new Set(x);
        for (const s of serials)
          if (on) n.add(s);
          else n.delete(s);
        return n;
      }),
  };
  return (
    <SelCtx.Provider value={ctx}>
      {enabled && sel.size > 0 && (
        <div className="bg-muted/60 flex flex-wrap items-center gap-2 rounded-lg border p-2 text-sm">
          <b>{sel.size} selected</b>
          <span className="text-muted-foreground">Move to</span>
          <NativeSelect className="w-44" value={to} onChange={(e) => setTo(e.target.value)}>
            {STAGES.filter((s) => s !== "Installed").map((s) => (
              <option key={s}>{s}</option>
            ))}
          </NativeSelect>
          {(to === "Under Repair" || to === "Awaiting Repair") && (
            <Input
              className="w-40"
              placeholder="Repair vendor"
              value={vendor}
              onChange={(e) => setVendor(e.target.value)}
            />
          )}
          {(to === "Under Repair" || to === "Awaiting Repair") && sel.size === 1 && (
            <Input
              className="w-56"
              placeholder="Core9 device fitted instead (if any)"
              aria-label="Core9 device fitted instead"
              value={replacement}
              onChange={(e) => setReplacement(e.target.value.trim())}
            />
          )}
          <Input
            className="w-64"
            placeholder="Reason (required)"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
          <Button
            size="sm"
            disabled={pending || reason.trim().length < 4}
            onClick={() =>
              start(async () => {
                const res = await moveDevicesAction({
                  serials: [...sel],
                  to,
                  reason: reason.trim(),
                  vendor,
                  location: "",
                  replacement: swap ? replacement : "",
                });
                if (!res.ok) {
                  toast.error(res.error);
                  return;
                }
                toast.success(
                  swap
                    ? `Moved to ${to}; Core9 device ${replacement} fitted on the vehicle`
                    : `${sel.size} device${sel.size === 1 ? "" : "s"} moved to ${to}`,
                );
                setSel(new Set());
                setReason("");
                setReplacement("");
                router.refresh();
              })
            }
          >
            Move devices
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setSel(new Set())}>
            Clear
          </Button>
        </div>
      )}
      {children}
    </SelCtx.Provider>
  );
}

export function SelectBox({ serial }: { serial: string }) {
  const c = useContext(SelCtx);
  if (!c) return null;
  return (
    <input
      type="checkbox"
      aria-label={`Select ${serial}`}
      checked={c.sel.has(serial)}
      onChange={(e) => c.toggle(serial, e.target.checked)}
    />
  );
}

export function SelectAll({ serials }: { serials: string[] }) {
  const c = useContext(SelCtx);
  if (!c) return null;
  const all = serials.length > 0 && serials.every((s) => c.sel.has(s));
  return (
    <input
      type="checkbox"
      aria-label="Select all on this page"
      checked={all}
      onChange={(e) => c.setAll(serials, e.target.checked)}
    />
  );
}
