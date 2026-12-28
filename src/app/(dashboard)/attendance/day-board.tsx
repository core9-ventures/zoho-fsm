"use client";

import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { Field } from "@/components/forms/field";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { endAttendanceAction } from "@/modules/attendance/attendance.actions";
import { distanceText, FENCE_LABEL, hoursText, type AttendanceEntry } from "@/modules/attendance/attendance.schema";

// Leaflet touches `window` when imported, so the map only loads in the browser.
const TechniciansMap = dynamic(() => import("@/components/maps/tech-map").then((m) => m.TechniciansMap), {
  ssr: false,
  loading: () => <Skeleton className="h-full w-full rounded-md" />,
});
const START = "#059669";
const END = "#dc2626";

export function DayBoard({ date, entries, missing, past }: { date: string; entries: AttendanceEntry[]; missing: { id: string; name: string }[]; past: boolean }) {
  const router = useRouter();
  const [focus, setFocus] = useState<string | null>(null);
  const [picture, setPicture] = useState<{ id: string; title: string } | null>(null);
  const [ending, setEnding] = useState<AttendanceEntry | null>(null);
  const [time, setTime] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const pins = entries.flatMap((e) =>
    ([["start", e.startFix, START, "S", `started ${e.start}`], ["end", e.endFix, END, "E", `ended ${e.end}`]] as const).flatMap(([key, p, color, mark, what]) =>
      p ? [{ id: `${e.id}:${key}`, lat: p.lat, lng: p.lng, label: `${e.technician} ${what} · ${e.place}`, color, mark, stale: false }] : [],
    ),
  );
  const people = new Set(entries.map((e) => e.technicianId)).size;

  const saveEnd = async () => {
    setBusy(true);
    const res = await endAttendanceAction(ending!.id, time);
    setBusy(false);
    if (!res.ok) return setError(res.fieldErrors?.time?.[0] ?? res.error);
    toast.success("Saved.");
    setEnding(null);
    router.refresh();
  };

  /** One side of a stay: the picture, the time, and how far from the place it was. */
  const side = (e: AttendanceEntry, key: "start" | "end") => {
    const [photo, at, fix, away] = key === "start" ? [e.startPhotoId, e.start, e.startFix, e.startDistanceM] : [e.endPhotoId, e.end, e.endFix, e.endDistanceM];
    const label = key === "start" ? "Started" : "Ended";
    const id = `${e.id}:${key}`;
    return (
      <div className="flex min-w-0 flex-1 items-center gap-2">
        {photo && (
          <button type="button" onClick={() => setPicture({ id: photo, title: `${e.technician}, ${label.toLowerCase()} ${at}` })} aria-label={`${label} picture of ${e.technician}`}>
            {/* eslint-disable-next-line @next/next/no-img-element -- authenticated API URL */}
            <img src={`/api/v1/attachments/${photo}?inline=1&thumb=1`} alt="" className="size-12 rounded-md border object-cover" />
          </button>
        )}
        <button type="button" disabled={!fix} onClick={() => setFocus(id)} className={cn("min-w-0 rounded-md px-1.5 py-1 text-left text-xs enabled:hover:bg-accent", focus === id && "bg-accent")}>
          <span className="block text-sm font-medium">
            <span className="mr-1.5 inline-block size-2 rounded-full" style={{ background: key === "start" ? START : END }} />
            {label} {at}
          </span>
          <span className={cn("text-muted-foreground", key === "end" && e.away && "font-medium text-amber-600")}>
            {!fix ? (photo ? "Location was off" : `Entered by ${e.endedBy}`) : away == null ? "Show on map" : `${distanceText(away)} from the place`}
          </span>
        </button>
      </div>
    );
  };

  return (
    <div className="grid gap-4 xl:grid-cols-[34rem_minmax(0,1fr)]">
      <div className="space-y-4">
        <Card className="h-fit gap-0 py-0">
          <p className="border-b px-4 py-2.5 text-sm font-semibold">
            At work <span className="text-muted-foreground font-normal">{people}</span>
          </p>
          {entries.length === 0 && <p className="text-muted-foreground p-6 text-center text-sm">{past ? "Nobody marked attendance on this day." : "Nobody has started yet."}</p>}
          <ul className="divide-y">
            {entries.map((e) => (
              <li key={e.id} className="space-y-2 px-4 py-3">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-sm font-medium">{e.technician}</p>
                    <p className="text-muted-foreground text-xs">
                      {e.place}
                      {e.day !== date && ` · since ${e.start}`}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    {e.fence !== "INSIDE" && (
                      <Badge variant="outline" className="border-amber-500/60 text-amber-600">
                        {FENCE_LABEL[e.fence]}
                      </Badge>
                    )}
                    <span className="text-sm font-medium tabular-nums">{e.minutes == null ? "" : hoursText(e.minutes)}</span>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  {side(e, "start")}
                  {e.endAt ? (
                    side(e, "end")
                  ) : (
                    <div className="flex flex-1 items-center gap-2 text-xs">
                      <span className="font-medium text-emerald-600">On duty</span>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          setTime("");
                          setError("");
                          setEnding(e);
                        }}
                      >
                        Forgot to end?
                      </Button>
                    </div>
                  )}
                </div>
              </li>
            ))}
          </ul>
        </Card>
        {missing.length > 0 && (
          <Card className="gap-0 py-0">
            <p className="border-b px-4 py-2.5 text-sm font-semibold">
              {past ? "Did not mark attendance" : "Not started yet"} <span className="text-muted-foreground font-normal">{missing.length}</span>
            </p>
            <p className="text-muted-foreground max-h-48 overflow-y-auto px-4 py-3 text-sm">{missing.map((m) => m.name).join(", ")}</p>
          </Card>
        )}
      </div>
      <Card className="relative isolate h-[28rem] overflow-hidden p-1 xl:h-[38rem]">
        <TechniciansMap pins={pins} focus={focus} onSelect={setFocus} />
      </Card>

      <Dialog open={!!picture} onOpenChange={(o) => !o && setPicture(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{picture?.title}</DialogTitle>
            <DialogDescription>The picture the technician took.</DialogDescription>
          </DialogHeader>
          {/* eslint-disable-next-line @next/next/no-img-element -- authenticated API URL */}
          {picture && <img src={`/api/v1/attachments/${picture.id}?inline=1`} alt={picture.title} className="max-h-[70svh] w-full rounded-md object-contain" />}
        </DialogContent>
      </Dialog>
      <Dialog open={!!ending} onOpenChange={(o) => !o && !busy && setEnding(null)}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>When did {ending?.technician} end?</DialogTitle>
            <DialogDescription>
              Started {ending?.start} at {ending?.place}. Your name is saved with the time.
            </DialogDescription>
          </DialogHeader>
          <Field label="End time" htmlFor="end-time" error={error}>
            <Input id="end-time" type="time" value={time} onChange={(e) => setTime(e.target.value)} />
          </Field>
          <DialogFooter>
            <Button variant="outline" onClick={() => setEnding(null)} disabled={busy}>
              Cancel
            </Button>
            <Button onClick={saveEnd} disabled={busy || !time}>
              Save
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
