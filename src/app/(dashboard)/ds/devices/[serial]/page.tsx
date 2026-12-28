import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { KV, TypeBadge } from "@/components/ds/domain/record-bits";
import { Panel, StatusBadge } from "@/components/ds/domain/widgets";
import { Badge } from "@/components/ui/badge";
import { formatDay } from "@/lib/ds/format";
import { dbFor, requireUser } from "@/lib/ds/auth";
import { canWriteDevices, fieldHidden } from "@/lib/ds/permissions";
import { Button } from "@/components/ui/button";
import { formatIn } from "@/lib/ds/tz";
import { RepairChecklist } from "../_components/repair-checklist";
import { repairChecklist } from "@/modules/ds/devices/devices.rules";
import { loadFleet, otherClientWith } from "@/modules/ds/fleet";
import { FleetFilterNotice, OtherClientNotice } from "@/components/ds/domain/other-client-notice";

export async function generateMetadata({ params }: { params: Promise<{ serial: string }> }): Promise<Metadata> {
  return { title: `Device ${decodeURIComponent((await params).serial)}` };
}

/** One device (legacy views.js:271-286 deviceDrawer): details, lifecycle (history + moves), records naming it. */
export default async function DevicePage({ params }: { params: Promise<{ serial: string }> }) {
  const serial = decodeURIComponent((await params).serial);
  const user = await requireUser();
  const fleet = await loadFleet(user);
  const d = fleet.dmap[serial];
  if (!d) {
    const other = await otherClientWith(user, "device", serial);
    if (other) return <OtherClientNotice what="device" label={serial} client={other} />;
    if (user.viewFleets.length)
      return <FleetFilterNotice what="device" label={serial} fleet={user.viewFleets.join(", ")} />;
    notFound();
  }
  if (fleet.scope.length && !(d.vid && fleet.vOk(d.vid))) notFound();
  const db = dbFor(user);
  const [lifecycle, moves] = await Promise.all([
    db.lifecycleEvent.findMany({ where: { serial }, orderBy: { date: "desc" } }),
    db.deviceMove.findMany({ where: { serial }, orderBy: { at: "desc" } }),
  ]);
  const recs = fleet.records.filter(
    (r) => !r.voided && (r.device === serial || r.newDevice === serial || r.newSerial === serial),
  );
  const v = d.vid ? fleet.vmap[d.vid] : undefined;
  const hw = (d.hw ?? {}) as Record<string, boolean | undefined>;
  const hideTech = fieldHidden(user, "tech");
  const checklist = repairChecklist(d.stage, moves);
  const stamp = (m: { by: string | null; at: Date | string | null }) =>
    m.at ? `${m.by ?? "—"} · ${formatIn(new Date(m.at), user.client.timeZone, "d MMM, HH:mm")}` : "";

  return (
    <div className="space-y-4">
      <div className="space-y-2">
        <p className="text-muted-foreground text-xs">
          <Link href="/ds/devices" className="hover:underline">
            Devices
          </Link>{" "}
          · {d.type}
        </p>
        <h1 className="font-mono text-2xl font-semibold">{d.serial}</h1>
        <div className="flex flex-wrap gap-1.5">
          <StatusBadge status={d.stage} of="device" />
          {d.autoFrom && <Badge variant="outline">Installed by a submitted record</Badge>}
          {canWriteDevices(user) && (
            <Button size="sm" variant="outline" asChild>
              <Link href={`/ds/devices/${encodeURIComponent(d.serial)}/edit`}>Edit</Link>
            </Button>
          )}
        </div>
      </div>
      <Panel title="Details">
        <KV
          items={[
            ["Type", d.type],
            ["Model", (d.model as string) || "Not recorded"],
            ["Ownership", (d.ownership as string) || "Not recorded"],
            [
              "Vehicle",
              v ? (
                <Link href={`/ds/fleet/${encodeURIComponent(v.id)}`} className="font-mono hover:underline">
                  {v.plate}
                </Link>
              ) : (
                "—"
              ),
            ],
            ["Location", d.location || "—"],
            ["Store", (d.store as string) || (d.fromStore ? `${d.fromStore} (before install)` : "—")],
            ["IMEI", (d.imei as string) || "—"],
            ["SIM", (d.sim as string) || "—"],
            ["Supplier", (d.supplier as string) || "—"],
            ["Repair vendor", (d.repairVendor as string) || "—"],
            ["Purchase date", formatDay((d.purchaseDate as string) || null)],
            ["Warranty until", formatDay((d.warrantyUntil as string) || null)],
          ]}
        />
        {Object.keys(hw).length > 0 && (
          <div className="mt-3 flex flex-wrap gap-2">
            {Object.entries(hw).map(([k, on]) => (
              <span
                key={k}
                className={`rounded-md border px-2 py-1 text-xs ${on ? "border-emerald-600/40 bg-emerald-600/10" : "text-muted-foreground"}`}
              >
                {on ? "● " : "○ "}
                {k}
              </span>
            ))}
          </div>
        )}
        {d.notes ? <p className="text-muted-foreground mt-3 text-sm">{d.notes as string}</p> : null}
      </Panel>
      {checklist && (
        <Panel title="Repair checklist">
          <RepairChecklist
            serial={d.serial}
            canEdit={canWriteDevices(user)}
            steps={checklist.steps.map((s) => ({
              key: s.key,
              label: s.label,
              done: s.done,
              note: stamp(s),
              canTick: s.canTick,
              canUntick: s.canUntick,
            }))}
          />
          <p className="text-muted-foreground mt-3 text-xs">
            The last ticked box is the device&apos;s stage. Inventory and the Dashboard counters change as soon as you
            tick.
          </p>
        </Panel>
      )}
      <Panel title="Lifecycle">
        {lifecycle.length || moves.length ? (
          <ul className="divide-y text-sm">
            {moves.map((m) => (
              <li key={m.id} className="flex flex-wrap gap-2 py-2">
                <span className="text-muted-foreground w-36 shrink-0">
                  {formatIn(new Date(m.at), user.client.timeZone)}
                </span>
                <StatusBadge status={m.from} of="device" /> → <StatusBadge status={m.to} of="device" />
                {m.vid && <span className="font-mono">{fleet.vmap[m.vid]?.plate ?? m.vid}</span>}
                <span className="text-muted-foreground">
                  {[m.reason, m.vendor, m.byName].filter(Boolean).join(" · ")}
                </span>
              </li>
            ))}
            {lifecycle.map((e) => (
              <li key={e.id} className="flex flex-wrap gap-2 py-2">
                <span className="text-muted-foreground w-36 shrink-0">
                  {formatDay(e.date.toISOString().slice(0, 10))}
                </span>
                <Badge variant="outline">{e.event}</Badge>
                {e.vid && <span className="font-mono">{fleet.vmap[e.vid]?.plate ?? e.vid}</span>}
                <span className="text-muted-foreground text-xs">{e.src}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-muted-foreground text-sm">No lifecycle recorded</p>
        )}
      </Panel>
      <Panel title="Records naming this device">
        {recs.length ? (
          <ul className="divide-y">
            {recs.map((r) => (
              <li key={r.id}>
                <Link
                  href={`/ds/records/${encodeURIComponent(r.id)}`}
                  className="hover:bg-accent/50 flex flex-wrap items-center gap-2 px-1 py-2 text-sm"
                >
                  <span className="text-muted-foreground w-24 shrink-0">{formatDay(r.date ?? null)}</span>
                  <TypeBadge type={r.type} />
                  <span className="font-mono">{r.plate}</span>
                  {!hideTech && r.techName && <span className="text-muted-foreground text-xs">{r.techName}</span>}
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-muted-foreground text-sm">No records</p>
        )}
      </Panel>
    </div>
  );
}
