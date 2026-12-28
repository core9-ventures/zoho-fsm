"use client";

import { useRouter } from "next/navigation";
import { useMemo, useState, useTransition } from "react";
import { ArrowRight, ClipboardPaste, Loader2, Search, Undo2 } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { fleetTypeOf } from "@/lib/ds/fleet-types";
import type { MoveResult } from "@/modules/ds/moves/moves.service";
import { moveVehiclesAction, previewMoveAction, undoMoveAction } from "@/modules/ds/moves/moves.actions";
import { parsePlates, plateId } from "@/modules/ds/vehicles/vehicles.rules";

type Vehicle = { id: string; code: string; plate: string; fleet: string; type: string; transporter: string; removed: boolean };
type Client = { id: string; key: string; name: string; fleets: string[] };

const plural = (n: number, word: string) => `${n.toLocaleString()} ${word}${n === 1 ? "" : "s"}`;
const FIELD = "border-input bg-background h-9 w-full rounded-md border px-3 text-sm";
/** The value of "vehicles without a fleet" in the list of fleets. */
const NO_FLEET = "(without a fleet)";

export function MoveVehicles({
  client,
  clients,
  vehicles,
  start,
}: {
  client: { id: string; name: string };
  clients: Client[];
  vehicles: Vehicle[];
  start: { fleet: string; code: string };
}) {
  const router = useRouter();
  const [fleet, setFleet] = useState(start.fleet && vehicles.some((v) => v.fleet === start.fleet) ? start.fleet : "");
  const [search, setSearch] = useState("");
  const [ticked, setTicked] = useState(() => new Set(vehicles.filter((v) => v.code === start.code).map((v) => v.id)));
  const [paste, setPaste] = useState<string | null>(null);
  const [notFound, setNotFound] = useState<string[]>([]);
  const [toId, setToId] = useState(client.id);
  const [keep, setKeep] = useState(true);
  const [name, setName] = useState("");
  const [reason, setReason] = useState("");
  const [plan, setPlan] = useState<MoveResult | null>(null);
  const [pending, run] = useTransition();

  const to = clients.find((c) => c.id === toId) ?? clients[0];
  const same = toId === client.id;
  const newFleet = same || !keep ? name.trim() : "";
  const types = useMemo(() => {
    const out = new Map<string, Map<string, number>>();
    for (const v of vehicles) {
      const own = out.get(v.type) ?? new Map<string, number>();
      out.set(v.type, own.set(v.fleet, (own.get(v.fleet) ?? 0) + 1));
    }
    return [...out].sort(([a], [b]) => a.localeCompare(b));
  }, [vehicles]);
  const words = search.trim().toLowerCase();
  const plate = plateId(words);
  const shown = vehicles.filter(
    (v) =>
      (!fleet || v.fleet === (fleet === NO_FLEET ? "" : fleet)) &&
      (!words ||
        `${v.plate} ${v.fleet} ${v.transporter}`.toLowerCase().includes(words) ||
        (plate !== "" && plateId(v.plate).includes(plate))),
  );
  const allShown = shown.length > 0 && shown.every((v) => ticked.has(v.id));
  const tick = (ids: string[], on: boolean) =>
    setTicked((was) => {
      const next = new Set(was);
      for (const id of ids) {
        if (on) next.add(id);
        else next.delete(id);
      }
      return next;
    });
  const input = { ids: [...ticked], toClientId: toId, fleet: newFleet, reason: reason.trim() };
  const ready = ticked.size > 0 && (!!newFleet || (!same && keep));

  const tickPasted = () => {
    const byPlate = new Map<string, string>();
    for (const v of vehicles) byPlate.set(plateId(v.code), v.id).set(plateId(v.plate), v.id);
    const codes = parsePlates(paste ?? "");
    if (!codes.length) return void toast.error("Paste at least one vehicle number.");
    const found = codes.filter((c) => byPlate.has(c));
    tick(
      found.map((c) => byPlate.get(c)!),
      true,
    );
    setNotFound(codes.filter((c) => !byPlate.has(c)));
    setPaste(null);
    toast.success(`${plural(found.length, "vehicle")} ticked.`);
  };
  const check = () =>
    run(async () => {
      const res = await previewMoveAction(input);
      if (!res.ok) return void toast.error(res.error);
      setPlan(res.data);
    });
  const undo = (batch: string) =>
    run(async () => {
      const res = await undoMoveAction(batch);
      if (!res.ok) return void toast.error(res.error);
      toast.success(`${plural(res.data.moved, "vehicle")} moved back.`);
      router.refresh();
    });
  const move = () =>
    run(async () => {
      const res = await moveVehiclesAction(input);
      if (!res.ok) return void toast.error(res.error);
      setPlan(null);
      setTicked(new Set());
      setFleet("");
      setReason("");
      toast.success(`${plural(res.data.moved, "vehicle")} moved to ${same ? newFleet : to.name}.`, {
        duration: 10_000,
        action: { label: "Undo", onClick: () => undo(res.data.batch) },
      });
      router.refresh();
    });

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-4 lg:grid-cols-[minmax(0,1fr)_22rem]">
      <Card>
        <CardHeader>
          <CardTitle className="text-base">1. Which vehicles</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="flex flex-col gap-2 xl:flex-row">
            <select aria-label="Fleet" value={fleet} onChange={(e) => setFleet(e.target.value)} className={`${FIELD} xl:w-64`}>
              <option value="">All fleets of {client.name}</option>
              {types.map(([type, own]) => (
                <optgroup key={type} label={type || "No fleet"}>
                  {[...own]
                    .sort(([a], [b]) => a.localeCompare(b))
                    .map(([f, n]) => (
                      <option key={f} value={f || NO_FLEET}>
                        {f || "Without a fleet"} ({n})
                      </option>
                    ))}
                </optgroup>
              ))}
            </select>
            <div className="relative flex-1">
              <Search className="text-muted-foreground absolute top-2.5 left-2.5 size-4" aria-hidden />
              <Input
                aria-label="Search vehicles"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search vehicle, fleet or transporter"
                className="pl-8"
              />
            </div>
            <Button type="button" variant="outline" onClick={() => setPaste(paste === null ? "" : null)}>
              <ClipboardPaste /> Paste a list
            </Button>
          </div>
          {paste !== null && (
            <div className="space-y-2">
              <Textarea
                aria-label="Vehicle numbers"
                rows={4}
                value={paste}
                onChange={(e) => setPaste(e.target.value)}
                placeholder="One vehicle number per line. A column copied from Excel works."
                className="font-mono"
              />
              <Button type="button" size="sm" onClick={tickPasted}>
                Tick these
              </Button>
            </div>
          )}
          {notFound.length > 0 && (
            <p className="text-sm text-amber-700 dark:text-amber-400">
              Not in {client.name}: {notFound.join(", ")}
            </p>
          )}
          <div className="rounded-lg border">
            <div className="bg-muted/50 flex items-center gap-3 border-b px-3 py-2 text-sm font-medium">
              <label className="flex cursor-pointer items-center gap-3">
                <Checkbox
                  checked={allShown}
                  disabled={!shown.length}
                  onCheckedChange={(on) =>
                    tick(
                      shown.map((v) => v.id),
                      on === true,
                    )
                  }
                />
                {fleet || words ? `All ${shown.length.toLocaleString()} shown` : `All ${shown.length.toLocaleString()} vehicles`}
              </label>
              <span className="ml-auto font-normal tabular-nums">
                {ticked.size.toLocaleString()} ticked
                {ticked.size > 0 && (
                  <button type="button" onClick={() => setTicked(new Set())} className="text-primary ml-2 hover:underline">
                    Clear
                  </button>
                )}
              </span>
            </div>
            <ul className="max-h-[28rem] divide-y overflow-y-auto">
              {shown.map((v) => (
                <li key={v.id}>
                  <label className="hover:bg-accent/50 flex cursor-pointer items-center gap-3 px-3 py-2 text-sm">
                    <Checkbox checked={ticked.has(v.id)} onCheckedChange={(on) => tick([v.id], on === true)} />
                    <span className="w-28 shrink-0 font-medium">{v.plate}</span>
                    <span className="min-w-0 flex-1 truncate">{v.fleet || "No fleet"}</span>
                    <span className="text-muted-foreground hidden min-w-0 flex-1 truncate sm:block">{v.transporter}</span>
                    {v.removed && <Badge variant="outline">Removed</Badge>}
                  </label>
                </li>
              ))}
              {!shown.length && <li className="text-muted-foreground px-3 py-8 text-center text-sm">No vehicles match.</li>}
            </ul>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">2. Where to</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4 text-sm">
          <label className="block space-y-1.5">
            <span className="font-medium">Client</span>
            <select value={toId} onChange={(e) => setToId(e.target.value)} className={FIELD}>
              {clients.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                  {c.id === client.id ? " (same client)" : ""}
                </option>
              ))}
            </select>
          </label>
          <fieldset className="space-y-2">
            <legend className="mb-1.5 font-medium">Fleet</legend>
            {!same && (
              <>
                <label className="flex items-center gap-2">
                  <input type="radio" name="fleet-choice" checked={keep} onChange={() => setKeep(true)} /> Keep the fleets they are in
                </label>
                <label className="flex items-center gap-2">
                  <input type="radio" name="fleet-choice" checked={!keep} onChange={() => setKeep(false)} /> Put them in one fleet
                </label>
              </>
            )}
            {(same || !keep) && (
              <>
                <Input
                  list="move-fleets"
                  aria-label="Fleet name"
                  value={name}
                  maxLength={60}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Choose a fleet or type a new name"
                />
                <datalist id="move-fleets">
                  {to.fleets.map((f) => (
                    <option key={f} value={f} />
                  ))}
                </datalist>
                {newFleet && (
                  <p className="text-muted-foreground text-xs">
                    {to.fleets.includes(newFleet) ? "An existing fleet." : "A new fleet."} It is listed under {fleetTypeOf(to, newFleet)}.
                  </p>
                )}
              </>
            )}
          </fieldset>
          <label className="block space-y-1.5">
            <span className="font-medium">Reason</span>
            <Textarea
              rows={2}
              maxLength={500}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Optional, saved in the activity log"
            />
          </label>
          <Button type="button" className="w-full" disabled={!ready || pending} onClick={check}>
            {pending ? <Loader2 className="animate-spin" /> : <ArrowRight />}
            {ticked.size ? `Move ${plural(ticked.size, "vehicle")}` : "Move vehicles"}
          </Button>
        </CardContent>
      </Card>

      <Dialog open={!!plan} onOpenChange={(open) => !open && setPlan(null)}>
        <DialogContent>
          {plan && (
            <>
              <DialogHeader>
                <DialogTitle>
                  {plan.moved
                    ? `Move ${plural(plan.moved, "vehicle")} to ${same ? newFleet : `${to.name}${newFleet ? `, ${newFleet}` : ""}`}?`
                    : "Nothing to move"}
                </DialogTitle>
                <DialogDescription>
                  {same
                    ? "Only the fleet changes. You can undo it below."
                    : `They leave ${client.name}: people of ${client.name} no longer see them. You can undo it below.`}
                </DialogDescription>
              </DialogHeader>
              {!same && plan.moved > 0 && (
                <ul className="list-disc space-y-1 pl-5 text-sm">
                  <li>
                    {plural(plan.devices, "device")} and {plural(plan.visits, "visit")} go with them, with tickets, pictures and
                    monitoring.
                  </li>
                  {plan.billed > 0 && (
                    <li>
                      {plural(plan.billed, "visit")} already invoiced or on a delivery note {plan.billed === 1 ? "stays" : "stay"} with{" "}
                      {client.name}.
                    </li>
                  )}
                </ul>
              )}
              {plan.skipped.length > 0 && (
                <div className="rounded-md border border-amber-500/50 px-3 py-2 text-sm">
                  <p className="font-medium">{plural(plan.skipped.length, "vehicle")} will not move</p>
                  <ul className="text-muted-foreground mt-1 max-h-40 overflow-y-auto">
                    {plan.skipped.map((s) => (
                      <li key={s.plate}>
                        {s.plate}: {s.why}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              <DialogFooter>
                <Button variant="outline" onClick={() => setPlan(null)}>
                  Cancel
                </Button>
                {plan.moved > 0 && (
                  <Button disabled={pending} onClick={move}>
                    {pending && <Loader2 className="animate-spin" />} Move
                  </Button>
                )}
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}

type Recent = {
  batch: string;
  at: string;
  by: string;
  reason: string;
  from: string;
  to: string;
  fleet: string;
  count: number;
  undone: boolean;
};

/** The latest moves out of or into this client, each with its Undo. */
export function RecentMoves({ moves }: { moves: Recent[] }) {
  const router = useRouter();
  const [busy, setBusy] = useState("");
  if (!moves.length) return null;
  const undo = async (batch: string) => {
    setBusy(batch);
    const res = await undoMoveAction(batch);
    setBusy("");
    if (!res.ok) return void toast.error(res.error);
    const left = res.data.skipped.length;
    toast.success(`${plural(res.data.moved, "vehicle")} moved back.${left ? ` ${left} could not be moved back.` : ""}`);
    router.refresh();
  };
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Recent moves</CardTitle>
      </CardHeader>
      <CardContent className="divide-y">
        {moves.map((m) => (
          <div key={m.batch} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-2.5 text-sm">
            <span className="min-w-0 flex-1">
              <b>{plural(m.count, "vehicle")}</b> {m.from === m.to ? `in ${m.from}` : `from ${m.from} to ${m.to}`}
              {m.fleet && `, fleet ${m.fleet}`}
              <span className="text-muted-foreground block text-xs">{[m.at, m.by, m.reason].filter(Boolean).join(" · ")}</span>
            </span>
            {m.undone ? (
              <span className="text-muted-foreground text-xs">Moved back</span>
            ) : (
              <Button size="sm" variant="outline" disabled={!!busy} onClick={() => undo(m.batch)}>
                {busy === m.batch ? <Loader2 className="animate-spin" /> : <Undo2 />} Undo
              </Button>
            )}
          </div>
        ))}
      </CardContent>
    </Card>
  );
}
