"use client";

import { CalendarPlus, Loader2, UserPlus, X } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState, useTransition } from "react";
import { toast } from "sonner";
import { Field, NativeSelect } from "@/components/forms/field";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import type { ActionResult } from "@/lib/action-result";
import { cn } from "@/lib/utils";
import { assignVisitAction, cancelVisitAction, logVisitAction } from "@/modules/visits/visits.actions";
import { kindOfVisit, VISIT_KINDS, type PlannedVisit, type VisitState, type VisitTechnician } from "@/modules/visits/visits.schema";

type Vehicle = { id: string; plate: string; sub: string };
type Errors = Record<string, string[] | undefined>;
type Open =
  | { what: "log"; vehicle?: Vehicle; type: string; date: string; note: string }
  | { what: "assign"; visit: { code: string; plate: string }; technicianId: string; date: string; time: string }
  | { what: "cancel"; visit: { code: string; plate: string }; reason: string };

const LISTS: { key: VisitState; label: string; empty: string }[] = [
  { key: "WAITING", label: "To assign", empty: "No visit is waiting for a technician." },
  { key: "GIVEN", label: "With a technician", empty: "No visit is with a technician now." },
  { key: "WORKING", label: "Started", empty: "Nobody is working on a planned visit now." },
  { key: "DONE", label: "Record to finish", empty: "No record is left to finish." },
];
const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
const dayOf = (iso: string) => (iso ? new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }) : "No day");
/** The next full hour, inside a working day. */
const nextHour = () => `${String(Math.min(Math.max(new Date().getHours() + 1, 9), 17)).padStart(2, "0")}:00`;

export function PlanVisits({
  client,
  today,
  visits,
  vehicles,
  technicians,
  canAssign,
  start,
  children,
}: {
  client: string;
  today: string;
  visits: PlannedVisit[];
  vehicles: Vehicle[];
  technicians: VisitTechnician[];
  canAssign: boolean;
  /** Came from a vehicle: the form opens for it. */
  start?: Vehicle;
  children: React.ReactNode;
}) {
  const router = useRouter();
  const [list, setList] = useState<VisitState>("WAITING");
  const [open, setOpen] = useState<Open | null>(start ? { what: "log", vehicle: start, type: "Service", date: today, note: "" } : null);
  const [errors, setErrors] = useState<Errors>({});
  const [busy, run] = useTransition();
  const rows = visits.filter((v) => v.state === list);

  const show = (next: Open | null) => {
    setErrors({});
    setOpen(next);
  };
  const assign = (v: { code: string; plate: string }, date: string, technicianId = "", time = "") =>
    show({ what: "assign", visit: v, technicianId, date: date < today ? today : date, time: time && date >= today ? time : nextHour() });

  function send<T>(work: () => Promise<ActionResult<T>>, then: (data: T) => void) {
    run(async () => {
      const res = await work();
      if (!res.ok) {
        setErrors(res.fieldErrors ?? {});
        return void toast.error(res.error);
      }
      then(res.data);
      router.refresh();
    });
  }
  const log = (andAssign: boolean) => {
    if (open?.what !== "log") return;
    if (!open.vehicle) return setErrors({ vehicle: ["Choose the vehicle."] });
    const { type, date, note, vehicle } = open;
    send(
      () => logVisitAction({ vehicle: vehicle.id, type, date, note }),
      (made) => {
        toast.success(`Visit logged for ${made.plate}.`);
        setList("WAITING");
        if (andAssign) assign(made, date);
        else show(null);
      },
    );
  };

  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Plan visits</h1>
          <p className="text-muted-foreground max-w-2xl text-sm">Log what a vehicle of {client} needs. Then give the visit to a technician, now or later.</p>
        </div>
        <Button onClick={() => show({ what: "log", type: "Service", date: today, note: "" })}>
          <CalendarPlus /> New visit
        </Button>
      </div>

      {children}

      <div role="tablist" aria-label="Planned visits" className="flex flex-wrap gap-1.5">
        {LISTS.map((l) => (
          <Button key={l.key} role="tab" aria-selected={list === l.key} size="sm" variant={list === l.key ? "default" : "outline"} onClick={() => setList(l.key)}>
            {l.label} <span className="tabular-nums opacity-70">{visits.filter((v) => v.state === l.key).length}</span>
          </Button>
        ))}
      </div>

      {rows.length ? (
        <ul className="bg-card divide-y rounded-lg border">
          {rows.map((v) => (
            <li key={v.code} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3">
              <div className="min-w-52 flex-1">
                <p className="flex flex-wrap items-center gap-2">
                  <Link href={`/ds/fleet/${encodeURIComponent(v.vid)}`} className="font-mono font-medium hover:underline">
                    {v.plate}
                  </Link>
                  <Badge variant="outline">{kindOfVisit(v.type).label}</Badge>
                </p>
                <p className="text-muted-foreground text-xs">{[v.transporter, v.note, v.loggedBy && `Logged by ${v.loggedBy}`].filter(Boolean).join(" · ")}</p>
              </div>
              <div className="min-w-32 text-sm">
                <p className={cn(v.late && "text-red-600 dark:text-red-400")}>
                  {dayOf(v.date)}
                  {v.time && `, ${v.time}`}
                </p>
                {v.late && <p className="text-xs text-red-600 dark:text-red-400">The day has passed</p>}
              </div>
              <div className="min-w-40 text-sm">
                <p>{v.technician?.name ?? <span className="text-muted-foreground">No technician yet</span>}</p>
                {v.job && (
                  <Link href={`/work-orders/${v.job.id}`} className="text-primary text-xs hover:underline">
                    {v.job.number}
                  </Link>
                )}
              </div>
              <div className="flex gap-1.5">
                {canAssign && (v.state === "WAITING" || v.state === "GIVEN") && (
                  <>
                    <Button size="sm" variant={v.state === "WAITING" ? "default" : "outline"} onClick={() => assign(v, v.date, v.technician?.id, v.time)}>
                      <UserPlus /> {v.state === "WAITING" ? "Assign" : "Change"}
                    </Button>
                    <Button size="icon" variant="ghost" className="size-8" aria-label={`Cancel the visit of ${v.plate}`} onClick={() => show({ what: "cancel", visit: v, reason: "" })}>
                      <X />
                    </Button>
                  </>
                )}
                {v.state === "DONE" && (
                  <Button size="sm" asChild>
                    <Link href={`/ds/records/${encodeURIComponent(v.code)}/edit`}>Finish record</Link>
                  </Button>
                )}
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-muted-foreground rounded-lg border border-dashed p-10 text-center text-sm">{LISTS.find((l) => l.key === list)!.empty}</p>
      )}

      <Dialog open={!!open} onOpenChange={(o) => !o && !busy && show(null)}>
        <DialogContent className="max-h-[92svh] overflow-y-auto">
          {open?.what === "log" && (
            <>
              <DialogHeader>
                <DialogTitle>New visit</DialogTitle>
                <DialogDescription>Only what is needed. The technician fills in the rest at the vehicle.</DialogDescription>
              </DialogHeader>
              <VehicleField vehicles={vehicles} value={open.vehicle} error={errors.vehicle?.[0]} onChange={(vehicle) => setOpen({ ...open, vehicle })} />
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="What is needed" htmlFor="visit-type" error={errors.type?.[0]}>
                  <NativeSelect id="visit-type" value={open.type} onChange={(e) => setOpen({ ...open, type: e.target.value })}>
                    {VISIT_KINDS.map((k) => (
                      <option key={k.type} value={k.type}>
                        {k.label}
                      </option>
                    ))}
                  </NativeSelect>
                </Field>
                <Field label="Planned day" htmlFor="visit-date" error={errors.date?.[0]}>
                  <Input id="visit-date" type="date" min={today} value={open.date} onChange={(e) => setOpen({ ...open, date: e.target.value })} />
                </Field>
              </div>
              <Field label="Note for the technician" htmlFor="visit-note" error={errors.note?.[0]}>
                <Textarea id="visit-note" rows={3} maxLength={1000} placeholder="e.g. camera blocked, ask for the depot manager" value={open.note} onChange={(e) => setOpen({ ...open, note: e.target.value })} />
              </Field>
              <DialogFooter>
                <Button variant="outline" disabled={busy} onClick={() => log(false)}>
                  Save, assign later
                </Button>
                {canAssign && (
                  <Button disabled={busy} onClick={() => log(true)}>
                    {busy && <Loader2 className="animate-spin" />} Save and assign
                  </Button>
                )}
              </DialogFooter>
            </>
          )}
          {open?.what === "assign" && (
            <>
              <DialogHeader>
                <DialogTitle>Assign {open.visit.plate}</DialogTitle>
                <DialogDescription>The technician is told at once and finds the visit on their phone.</DialogDescription>
              </DialogHeader>
              <Field label="Technician" htmlFor="visit-tech" error={errors.technicianId?.[0]} hint={technicians.length ? undefined : "Add technicians under Users first."}>
                <NativeSelect id="visit-tech" value={open.technicianId} onChange={(e) => setOpen({ ...open, technicianId: e.target.value })}>
                  <option value="">Choose a technician</option>
                  {technicians.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
                </NativeSelect>
              </Field>
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Day" htmlFor="visit-day" error={errors.date?.[0]}>
                  <Input id="visit-day" type="date" min={today} value={open.date} onChange={(e) => setOpen({ ...open, date: e.target.value })} />
                </Field>
                <Field label="Time" htmlFor="visit-time" error={errors.time?.[0] ?? errors.start?.[0]}>
                  <Input id="visit-time" type="time" step={900} value={open.time} onChange={(e) => setOpen({ ...open, time: e.target.value })} />
                </Field>
              </div>
              <DialogFooter>
                <Button variant="outline" disabled={busy} onClick={() => show(null)}>
                  Later
                </Button>
                <Button
                  disabled={busy || !open.technicianId}
                  onClick={() =>
                    send(
                      () => assignVisitAction({ code: open.visit.code, technicianId: open.technicianId, date: open.date, time: open.time }),
                      (r) => {
                        toast.success(r.message);
                        show(null);
                      },
                    )
                  }
                >
                  {busy && <Loader2 className="animate-spin" />} Assign
                </Button>
              </DialogFooter>
            </>
          )}
          {open?.what === "cancel" && (
            <>
              <DialogHeader>
                <DialogTitle>Cancel the visit of {open.visit.plate}?</DialogTitle>
                <DialogDescription>It leaves this list. The record stays in the archive with your reason, and the technician is told.</DialogDescription>
              </DialogHeader>
              <Field label="Reason" htmlFor="visit-reason" error={errors.reason?.[0]}>
                <Input id="visit-reason" maxLength={300} value={open.reason} onChange={(e) => setOpen({ ...open, reason: e.target.value })} />
              </Field>
              <DialogFooter>
                <Button variant="outline" disabled={busy} onClick={() => show(null)}>
                  Keep the visit
                </Button>
                <Button
                  variant="destructive"
                  disabled={busy || open.reason.trim().length < 4}
                  onClick={() =>
                    send(
                      () => cancelVisitAction({ code: open.visit.code, reason: open.reason }),
                      (r) => {
                        toast.success(`Visit of ${r.plate} cancelled.`);
                        show(null);
                      },
                    )
                  }
                >
                  Cancel the visit
                </Button>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}

function VehicleField({ vehicles, value, error, onChange }: { vehicles: Vehicle[]; value?: Vehicle; error?: string; onChange: (v?: Vehicle) => void }) {
  const [q, setQ] = useState("");
  const hits = useMemo(() => {
    const n = norm(q);
    return n.length < 2 ? [] : vehicles.filter((v) => norm(v.plate + v.sub).includes(n)).slice(0, 6);
  }, [q, vehicles]);

  if (value)
    return (
      <Field label="Vehicle">
        <div className="flex items-center gap-3 rounded-md border px-3 py-2">
          <span className="font-mono font-medium">{value.plate}</span>
          <span className="text-muted-foreground min-w-0 flex-1 truncate text-xs">{value.sub}</span>
          <Button size="sm" variant="ghost" onClick={() => onChange(undefined)}>
            Change
          </Button>
        </div>
      </Field>
    );
  return (
    <Field label="Vehicle" htmlFor="visit-vehicle" error={error}>
      <Input id="visit-vehicle" autoFocus autoComplete="off" placeholder="Type a plate, e.g. ABC-123" value={q} onChange={(e) => setQ(e.target.value)} />
      {norm(q).length >= 2 && (
        <ul className="max-h-56 divide-y overflow-y-auto rounded-md border">
          {hits.map((v) => (
            <li key={v.id}>
              <button type="button" className="hover:bg-accent flex w-full items-center gap-3 px-3 py-2 text-left text-sm" onClick={() => onChange(v)}>
                <span className="font-mono font-medium">{v.plate}</span>
                <span className="text-muted-foreground min-w-0 flex-1 truncate text-xs">{v.sub}</span>
              </button>
            </li>
          ))}
          {!hits.length && <li className="text-muted-foreground px-3 py-3 text-sm">No vehicle with that plate in the fleet.</li>}
        </ul>
      )}
    </Field>
  );
}
