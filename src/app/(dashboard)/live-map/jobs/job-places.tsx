"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { useState } from "react";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { distanceKm, type Place } from "@/lib/geo";
import { cn } from "@/lib/utils";
import type { JobStop } from "@/modules/field/field.schema";

// Leaflet touches `window` when imported, so the map only loads in the browser.
const TechniciansMap = dynamic(() => import("@/components/maps/tech-map").then((m) => m.TechniciansMap), {
  ssr: false,
  loading: () => <Skeleton className="h-full w-full rounded-md" />,
});

type Row = JobStop & { startTime: string; endTime: string };
const START = "#059669";
const END = "#dc2626";

export function JobPlaces({ stops }: { stops: Row[] }) {
  const [focus, setFocus] = useState<string | null>(null);
  const pins = stops.flatMap((s) =>
    ([["start", s.start, START, "S", s.startTime], ["end", s.end, END, "E", s.endTime]] as const).flatMap(([key, p, color, mark, at]) =>
      p?.lat != null && p.lng != null
        ? [{ id: `${s.id}:${key}`, lat: p.lat, lng: p.lng, label: `${s.technician} ${key === "start" ? "started" : "ended"} ${at} · ${s.what}`, color, mark, stale: false }]
        : [],
    ),
  );

  const end = (s: Row, key: "start" | "end") => {
    const p: Place | null = s[key];
    const label = key === "start" ? "Started" : "Ended";
    if (!p) return <span className="text-muted-foreground text-xs">{key === "end" ? "Still working" : "Start not recorded"}</span>;
    const away = s.site && p.lat != null && p.lng != null ? distanceKm(p.lat, p.lng, s.site.lat, s.site.lng) : null;
    return (
      <button
        type="button"
        disabled={p.lat == null}
        onClick={() => setFocus(`${s.id}:${key}`)}
        className={cn("rounded-md border px-2 py-1 text-left text-xs enabled:hover:bg-accent", focus === `${s.id}:${key}` && "bg-accent")}
      >
        <span className="mr-1.5 inline-block size-2 rounded-full" style={{ background: key === "start" ? START : END }} />
        {label} {key === "start" ? s.startTime : s.endTime}
        {p.lat == null && <span className="font-medium text-amber-600"> · location was off</span>}
        {away != null && (
          <span className={away > 1 ? "font-medium text-amber-600" : "text-emerald-600"}>
            {" · "}
            {away < 0.1 ? "at the site" : `${away.toFixed(1)} km from the site`}
          </span>
        )}
      </button>
    );
  };

  return (
    <div className="grid gap-4 lg:grid-cols-[26rem_minmax(0,1fr)]">
      <Card className="h-fit gap-0 py-0 lg:max-h-[38rem] lg:overflow-y-auto">
        {stops.length === 0 && <p className="text-muted-foreground p-6 text-center text-sm">No job was started or ended on this day.</p>}
        <ul className="divide-y">
          {stops.map((s) => (
            <li key={s.id} className="space-y-1.5 px-3 py-2.5">
              <p className="text-sm font-medium">{s.technician}</p>
              <p className="text-muted-foreground text-xs">
                <Link href={s.href} className="hover:underline">
                  {s.what}
                </Link>
                {s.customer && ` · ${s.customer}`}
              </p>
              <div className="flex flex-wrap gap-1.5">
                {end(s, "start")}
                {end(s, "end")}
              </div>
            </li>
          ))}
        </ul>
      </Card>
      <Card className="relative isolate h-[28rem] overflow-hidden p-1 lg:h-[38rem]">
        <TechniciansMap pins={pins} focus={focus} onSelect={setFocus} />
      </Card>
    </div>
  );
}
