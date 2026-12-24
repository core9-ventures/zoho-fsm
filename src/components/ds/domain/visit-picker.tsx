"use client";

import Link from "next/link";
import { ArrowLeft, Cpu, Plus, Trash2, Wrench, Zap } from "lucide-react";
import { useMemo, useState } from "react";
import { Input } from "@/components/ui/input";

type V = { id: string; plate: string; sub: string; servicedQ: boolean };

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");

const ACTIVITIES = [
  { type: "Service", label: "Service", sub: "Routine visit", icon: Wrench },
  { type: "New Installation", label: "Installation", sub: "Fit a device", icon: Zap },
  { type: "Device Replacement", label: "Device replacement", sub: "Swap the device", icon: Cpu },
  { type: "Device Removal", label: "Device removal", sub: "Take the device out", icon: Trash2 },
];

/** Step 1: find the vehicle in a list. Step 2: say what was done. Then the visit form opens filled in. */
export function VisitPicker({ vehicles }: { vehicles: V[] }) {
  const [q, setQ] = useState("");
  const [pick, setPick] = useState<V | null>(null);
  const hits = useMemo(() => {
    const n = norm(q);
    return (n.length < 2 ? vehicles.slice(0, 8) : vehicles.filter((v) => norm(v.plate + v.sub).includes(n))).slice(0, 12);
  }, [q, vehicles]);

  if (pick)
    return (
      <div className="space-y-3">
        <button className="text-muted-foreground inline-flex items-center gap-1 text-sm" onClick={() => setPick(null)}>
          <ArrowLeft className="size-4" /> Choose another vehicle
        </button>
        <div className="rounded-xl border p-4">
          <div className="font-mono text-lg font-semibold">{pick.plate}</div>
          <div className="text-muted-foreground text-xs">{pick.sub || "—"}</div>
        </div>
        <p className="text-sm font-medium">What did you do?</p>
        <div className="grid grid-cols-2 gap-3">
          {ACTIVITIES.map(({ type, label, sub, icon: Icon }) => (
            <Link
              key={type}
              href={`/ds/records/new?type=${encodeURIComponent(type)}&vid=${encodeURIComponent(pick.id)}`}
              className="hover:bg-accent flex min-h-24 flex-col justify-between gap-1 rounded-xl border p-4"
            >
              <Icon className="text-primary size-6" />
              <span className="font-medium">{label}</span>
              <span className="text-muted-foreground text-xs">
                {type === "Service" && pick.servicedQ ? "Already serviced this quarter: logged as an extra visit" : sub}
              </span>
            </Link>
          ))}
        </div>
      </div>
    );

  return (
    <div className="space-y-3">
      <Input
        value={q}
        onChange={(e) => setQ(e.target.value)}
        placeholder="Type a plate, e.g. JW-9522"
        inputMode="search"
        autoComplete="off"
        autoFocus
        className="h-12 text-base"
        aria-label="Find the vehicle"
      />
      <ul className="divide-y rounded-xl border">
        {hits.map((v) => (
          <li key={v.id}>
            <button className="hover:bg-accent flex w-full items-center gap-3 px-4 py-3 text-left" onClick={() => setPick(v)}>
              <span className="font-mono font-medium">{v.plate}</span>
              <span className="text-muted-foreground min-w-0 flex-1 truncate text-xs">{v.sub}</span>
            </button>
          </li>
        ))}
        {!hits.length && <li className="text-muted-foreground px-4 py-4 text-sm">No vehicle with that plate in the fleet.</li>}
      </ul>
      <Link
        href="/ds/records/new?type=New+Installation"
        className="text-primary inline-flex items-center gap-1 text-sm"
      >
        <Plus className="size-4" /> The vehicle is new: log an installation for a new plate
      </Link>
    </div>
  );
}
