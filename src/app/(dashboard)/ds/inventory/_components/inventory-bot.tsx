"use client";

import { Bot, Upload } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState, useTransition } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { BotSteps } from "@/components/bots/bot-steps";
import { explained } from "@/lib/explain";
import type { ActionResult } from "@/lib/ds/action-result";
import type { PlanRow } from "@/modules/ds/bots";
import { approveDeviceListAction, decideDevicesAction, readDeviceListAction, reserveSpareAction, setOwnersAction, sortRemovedAction } from "@/modules/ds/bots/inventory.actions";

type State = {
  own: string;
  store: string;
  list: { file: string; at: string; by: string; owner: PlanRow[]; ready: PlanRow[]; off: PlanRow[]; ask: PlanRow[]; check: PlanRow[]; right: number } | null;
  matches: { vid: string; plate: string; serial: string; own: boolean }[];
  removed: { serial: string; place: string; owner: string }[];
  noOwner: { serial: string; plate: string }[];
  waiting: number;
  ownSpares: number;
  otherSpares: number;
  low: boolean;
  longRepair: number;
};
const n = (count: number, one: string) => `${count} ${one}${count === 1 ? "" : "s"}`;

/** For each task: what you can do, and what happens next. */
const STEPS: Record<string, readonly [string, string]> = {
  owner: ["Look through the list, then press Approve.", "Only the owner is written down. Every device stays on its vehicle and with its client."],
  noOwner: ["Say whose they are, for all of them or for one.", "The owner shows on each device. You can change a single one later on its page."],
  ready: ["Look through the list, then press Approve.", "The devices move to the client's own stock and no longer count as Core9 stock."],
  off: ["Press Approve if these are really not in use. For one that is, press Still in use.", "The devices come off their vehicles in the records and go to the store."],
  ask: ["Choose for each device: Still in use, or Not in use. If you are not sure, ask the client.", "Still in use stays on its vehicle. Not in use goes to the store."],
  check: ["Read the reason in the last column and correct the device first, or take it off the list.", "Upload the list again once they are corrected."],
  removed: ["Test each device, then choose: keep as spare, or send to repair.", "A spare is ready for the next vehicle. The others go to the repair list."],
  match: ["Press Reserve to set the spare aside for this vehicle.", "Plan the installation. The device shows as installed after the visit."],
};

/** The Inventory bot: what it found, and one button for each piece of work. */
export function InventoryBot({ state: s, repairHref }: { state: State; repairHref: string }) {
  const router = useRouter();
  const file = useRef<HTMLInputElement>(null);
  const [busy, start] = useTransition();
  const [open, setOpen] = useState("");

  const run = <T,>(work: () => Promise<ActionResult<T>>, said: (d: T) => string) =>
    start(async () => {
      const res = await work();
      if (!res.ok) return void toast.error(res.error);
      toast.success(said(res.data));
      router.refresh();
    });
  const decide = (rows: PlanRow[], what: "off" | "keep" | "owner" | "drop", said: string) =>
    run(() => decideDevicesAction({ serials: rows.map((r) => r.serial), what }), (d) => `${n(d.done, "device")} ${said}`);

  const sort = (serials: string[], to: "Available" | "Awaiting Repair") =>
    run(() => sortRemovedAction({ serials, to }), (d) => `${n(d.done, "device")} ${to === "Available" ? "kept as spare" : "sent to repair"}`);

  const task = (key: string, title: string, rows: { key: string; cells: string[]; action?: React.ReactNode }[], buttons: React.ReactNode, hint: string) => (
    <li className="space-y-2 p-3">
      <div className="flex flex-wrap items-center gap-2">
        <div className="min-w-56 flex-1" {...explained(hint, STEPS[key], title)}>
          <p className="text-sm font-medium">{title}</p>
          <p className="text-muted-foreground text-xs">{hint}</p>
        </div>
        <Button size="sm" variant="ghost" aria-expanded={open === key} onClick={() => setOpen(open === key ? "" : key)}>
          {open === key ? "Hide" : "Show devices"}
        </Button>
        {buttons}
      </div>
      {open === key && <BotSteps steps={STEPS[key]} />}
      {open === key && (
        <div className="max-h-72 overflow-auto rounded-md border">
          <table className="w-full text-sm">
            <tbody>
              {rows.map((r) => (
                <tr key={r.key} className="hover:bg-accent/40 border-b last:border-0" {...explained(hint, STEPS[key], r.cells[0])}>
                  {r.cells.map((c, i) => (
                    <td key={i} className={i === 0 ? "px-3 py-1.5 font-mono" : "text-muted-foreground px-3 py-1.5"}>
                      {c}
                    </td>
                  ))}
                  {r.action && <td className="px-3 py-1.5 text-right">{r.action}</td>}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </li>
  );
  const lines = (rows: PlanRow[], actions?: (r: PlanRow) => React.ReactNode) =>
    rows.map((r) => ({ key: r.serial, cells: [r.serial, r.plate ?? "", r.why], action: actions?.(r) }));

  const whose = (serials: string[], to: "client" | "core9") =>
    run(() => setOwnersAction({ serials, whose: to }), (d) => `${n(d.done, "device")} marked as ${to === "core9" ? "Core9-owned" : s.own}`);

  const l = s.list;
  const left = l ? l.owner.length + l.ready.length + l.off.length + l.ask.length + l.check.length : 0;
  const nothing = !left && !s.removed.length && !s.noOwner.length && !s.matches.length && !s.low && !s.longRepair;

  return (
    <section aria-label="Inventory bot" className="bg-card rounded-lg border">
      <div className="flex flex-wrap items-center gap-3 border-b p-3">
        <span className="bg-primary/10 text-primary rounded-md p-2">
          <Bot className="size-5" aria-hidden />
        </span>
        <div className="min-w-56 flex-1">
          <h2 className="text-sm font-semibold">Inventory bot</h2>
          <p className="text-muted-foreground text-xs">
            {n(s.ownSpares, `${s.own} spare`)}, {n(s.otherSpares, "other spare")}, {n(s.waiting, "vehicle")} waiting for a device
          </p>
        </div>
        <input
          ref={file}
          type="file"
          accept=".xlsx"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = "";
            if (!f) return;
            const form = new FormData();
            form.set("file", f);
            run(() => readDeviceListAction(form), (d) => `${n(d.devices, "device")} read. Nothing has changed yet: check and approve below.`);
          }}
        />
        <Button size="sm" variant="outline" disabled={busy} onClick={() => file.current?.click()} title="Excel with the column Device ID. Sold on, Vehicle no and Device location are read too">
          <Upload className="size-4" aria-hidden /> Upload sold devices
        </Button>
      </div>
      <ul className="divide-y">
        {!!l?.owner.length &&
          task(
            "owner",
            `Record ${n(l.owner.length, "device")} as ${s.own}`,
            lines(l.owner),
            <Button size="sm" disabled={busy} onClick={() => decide(l.owner, "owner", `recorded as ${s.own}`)}>
              Approve
            </Button>,
            `They stay on their vehicles, also those at another client. From ${l.file}${l.right ? `, ${l.right} already right` : ""}.`,
          )}
        {!!l?.ready.length &&
          task(
            "ready",
            `Mark ${n(l.ready.length, "device")} as ${s.own}`,
            lines(l.ready),
            <Button size="sm" disabled={busy} onClick={() => run(approveDeviceListAction, (d) => `${n(d.done, "device")} done${d.failed.length ? `. Not done: ${d.failed.slice(0, 3).join("; ")}` : ""}`)}>
              Approve
            </Button>,
            `They go to ${s.store}, out of the Core9 stock. From ${l.file}${l.right ? `, ${l.right} already right` : ""}.`,
          )}
        {!!l?.off.length &&
          task(
            "off",
            `Take ${n(l.off.length, "device")} off ${l.off.length === 1 ? "its vehicle" : "their vehicles"}`,
            lines(l.off, (r) => (
              <Button size="sm" variant="ghost" disabled={busy} onClick={() => decide([r], "keep", "stays on its vehicle")}>
                Still in use
              </Button>
            )),
            <Button size="sm" disabled={busy} onClick={() => decide(l.off, "off", `moved to ${s.store}`)}>
              Approve
            </Button>,
            "Your list says not in use, and the vehicle is offline.",
          )}
        {!!l?.ask.length &&
          task(
            "ask",
            `${n(l.ask.length, "device")} may be in use: you decide`,
            lines(l.ask, (r) => (
              <span className="flex justify-end gap-1">
                <Button size="sm" variant="outline" disabled={busy} onClick={() => decide([r], "keep", "stays on its vehicle")}>
                  Still in use
                </Button>
                <Button size="sm" variant="outline" disabled={busy} onClick={() => decide([r], "off", `moved to ${s.store}`)}>
                  Not in use
                </Button>
              </span>
            )),
            null,
            "Your list says not in use, but the portal shows them on a vehicle.",
          )}
        {!!l?.check.length &&
          task(
            "check",
            `${n(l.check.length, "device")} the bot cannot change`,
            lines(l.check),
            <Button size="sm" variant="outline" disabled={busy} onClick={() => decide(l.check, "drop", "taken off the list")}>
              Take off the list
            </Button>,
            "Your list and the records do not agree, another client has them, or they are scrap.",
          )}
        {!!s.noOwner.length &&
          task(
            "noOwner",
            `${n(s.noOwner.length, "device")} on vehicles without an owner`,
            s.noOwner.map((d) => ({
              key: d.serial,
              cells: [d.serial, d.plate],
              action: (
                <span className="flex justify-end gap-1">
                  <Button size="sm" variant="ghost" disabled={busy} onClick={() => whose([d.serial], "client")}>
                    {s.own}
                  </Button>
                  <Button size="sm" variant="ghost" disabled={busy} onClick={() => whose([d.serial], "core9")}>
                    Core9-owned
                  </Button>
                </span>
              ),
            })),
            <span className="flex flex-wrap gap-1">
              <Button size="sm" variant="outline" disabled={busy} onClick={() => whose(s.noOwner.map((d) => d.serial), "client")}>
                All {s.own}
              </Button>
              <Button size="sm" variant="outline" disabled={busy} onClick={() => whose(s.noOwner.map((d) => d.serial), "core9")}>
                All Core9-owned
              </Button>
            </span>,
            "Nobody has recorded whose they are.",
          )}
        {!!s.removed.length &&
          task(
            "removed",
            `${n(s.removed.length, "removed device")} to sort`,
            s.removed.map((d) => ({
              key: d.serial,
              cells: [d.serial, d.owner || "Owner not recorded", d.place || "Place not recorded"],
              action: (
                <span className="flex justify-end gap-1">
                  <Button size="sm" variant="outline" disabled={busy} onClick={() => sort([d.serial], "Available")}>
                    Works, keep as spare
                  </Button>
                  <Button size="sm" variant="outline" disabled={busy} onClick={() => sort([d.serial], "Awaiting Repair")}>
                    Send to repair
                  </Button>
                </span>
              ),
            })),
            null,
            "They came off a vehicle, and nobody said if they still work.",
          )}
        {!!s.matches.length &&
          task(
            "match",
            `${n(s.waiting, "vehicle")} waiting: a spare is ready for ${s.matches.length}`,
            s.matches.map((m) => ({
              key: m.vid,
              cells: [m.plate, `Device ${m.serial}`, m.own ? s.own : "Not the client's own"],
              action: (
                <Button size="sm" variant="outline" disabled={busy} onClick={() => run(() => reserveSpareAction({ serial: m.serial, vid: m.vid }), (d) => `Device ${m.serial} reserved for ${d.plate}`)}>
                  Reserve
                </Button>
              ),
            })),
            null,
            `The client's own spares are used first.`,
          )}
        {s.low && (
          <li className="p-3 text-sm">
            {s.ownSpares ? `Only ${n(s.ownSpares, "spare")} left` : "No spares"} that the client owns.
          </li>
        )}
        {!!s.longRepair && (
          <li className="flex flex-wrap items-center gap-2 p-3 text-sm">
            <span className="flex-1">{n(s.longRepair, "device")} in repair for more than 30 days.</span>
            <Button size="sm" variant="ghost" asChild>
              <Link href={repairHref}>Show</Link>
            </Button>
          </li>
        )}
        {nothing && <li className="text-muted-foreground p-3 text-sm">Nothing to do now.</li>}
      </ul>
    </section>
  );
}
