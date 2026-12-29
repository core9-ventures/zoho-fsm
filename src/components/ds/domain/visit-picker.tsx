"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, Plus } from "lucide-react";
import { useMemo, useState } from "react";
import { entryHref, ENTRY_TYPES, EntryTypes, type EntryKey } from "@/components/ds/domain/entry-types";
import { Input } from "@/components/ui/input";

type V = { id: string; plate: string; sub: string; servicedQ: boolean };

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");

/** Step 1: find the vehicle in a list. Step 2: say what was done. Then the visit form opens filled in. */
export function VisitPicker({ vehicles, entry }: { vehicles: V[]; /** Already chosen: picking the vehicle opens the form. */ entry?: EntryKey }) {
  const router = useRouter();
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
        <EntryTypes
          hrefOf={(key) => entryHref(key, pick.id)}
          subOf={(key) => (key === "Service" && pick.servicedQ ? "Done this quarter: logged as an extra visit" : undefined)}
        />
      </div>
    );

  return (
    <div className="space-y-3">
      {entry && <p className="text-sm font-medium">{ENTRY_TYPES.find((e) => e.key === entry)!.label}: which vehicle?</p>}
      <Input
        value={q}
        onChange={(e) => setQ(e.target.value)}
        placeholder="Type a plate, e.g. JW-1234"
        inputMode="search"
        autoComplete="off"
        autoFocus
        className="h-12 text-base"
        aria-label="Find the vehicle"
      />
      <ul className="divide-y rounded-xl border">
        {hits.map((v) => (
          <li key={v.id}>
            <button className="hover:bg-accent flex w-full items-center gap-3 px-4 py-3 text-left" onClick={() => (entry ? router.push(entryHref(entry, v.id)) : setPick(v))}>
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
