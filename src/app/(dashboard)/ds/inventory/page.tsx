import type { Metadata } from "next";
import Link from "next/link";
import { Pagination } from "@/components/data-table/pagination";
import { SearchInput } from "@/components/data-table/search-input";
import { hrefWith, facet, norm, pageOf, sp, type SP } from "@/components/ds/domain/list-tools";
import { Kpi, LinkTabs, PageHeader, StatusBadge, urlWith } from "@/components/ds/domain/widgets";
import { BulkMove, SelectAll, SelectBox } from "./_components/bulk-move";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatDay } from "@/lib/ds/format";
import { dbFor, requireUser } from "@/lib/ds/auth";
import { canWriteDevices } from "@/lib/ds/permissions";
import { formatIn } from "@/lib/ds/tz";
import { cn } from "@/lib/ds/utils";
import { INV_CATS, STAGES } from "@/modules/ds/fleet/derive";
import { InventoryBot } from "./_components/inventory-bot";
import { ZohoTickets } from "./_components/zoho-tickets";
import { canUseInventoryBot, inventoryBot } from "@/modules/ds/bots";
import { zohoTickets } from "@/modules/ds/integrations/zoho-tickets";
import { loadFleet } from "@/modules/ds/fleet";
import { ScreenWidgets } from "@/components/overview/screen-widgets";

export const metadata: Metadata = { title: "Inventory" };

const PATH = "/ds/inventory";

/** Inventory module (legacy views.js:129-151): stock by stage, and the log of every move. */
export default async function InventoryPage({ searchParams }: { searchParams: Promise<SP> }) {
  const params = await searchParams;
  const user = await requireUser();
  const fleet = await loadFleet(user);
  const db = dbFor(user);
  const tab = sp(params, "tab") || "stock";
  const moveCount = await db.deviceMove.count();

  return (
    <div className="space-y-4">
      <PageHeader
        title="Inventory"
        note="Devices by where they are: in store, on a vehicle, or in repair."
        actions={
          canWriteDevices(user) ? (
            <Button asChild>
              <Link href="/ds/devices/new">Add to inventory</Link>
            </Button>
          ) : undefined
        }
      />
      <LinkTabs
        tabs={[
          { key: "stock", label: "Stock dashboard" },
          { key: "log", label: "Transaction log", count: moveCount },
        ]}
        current={tab}
        hrefFor={(k) => urlWith(PATH, { tab: k === "stock" ? "" : k })}
      />
      {tab !== "log" && canUseInventoryBot(user) && (
        <InventoryBot state={await inventoryBot.state(user, db)} repairHref={`${PATH}?stage=${encodeURIComponent("Awaiting Repair,Under Repair")}`} />
      )}
      {tab === "log" ? <MoveLog user={user} fleet={fleet} /> : <Stock fleet={fleet} params={params} user={user} />}
      {tab !== "log" && <RepairTickets user={user} />}
    </div>
  );
}

async function Stock({
  fleet,
  params,
  user,
}: {
  fleet: Awaited<ReturnType<typeof loadFleet>>;
  params: SP;
  user: Awaited<ReturnType<typeof requireUser>>;
}) {
  const all = fleet.devices;
  const st = facet(all, (d) => d.stage);
  const stages = sp(params, "stage").split(",").filter(Boolean);
  const q = norm(sp(params, "search"));
  const plate = (vid: unknown) => (vid ? fleet.vmap[vid as string]?.plate : "") || "";
  const base = all.filter((d) => !q || norm(`${d.serial}${plate(d.vid)}${d.location ?? ""}`).includes(q));
  const rows = base
    .filter((d) => !stages.length || stages.includes(d.stage ?? ""))
    .sort((a, b) => a.serial.localeCompare(b.serial));
  const pg = pageOf(rows, params);
  const chipCounts = facet(base, (d) => d.stage);

  // last movement per device: portal move, else the last lifecycle event (legacy views.js:143)
  const serials = pg.items.map((d) => d.serial);
  const db = dbFor(user);
  const [moves, life] = await Promise.all([
    db.deviceMove.findMany({ where: { serial: { in: serials } }, orderBy: { at: "desc" } }),
    db.lifecycleEvent.findMany({ where: { serial: { in: serials } }, orderBy: { date: "asc" } }),
  ]);
  const lastMove = new Map<string, (typeof moves)[number]>();
  for (const m of moves) if (!lastMove.has(m.serial)) lastMove.set(m.serial, m);
  const lastLife = new Map<string, (typeof life)[number]>();
  for (const e of life) lastLife.set(e.serial, e);

  const toggle = (s: string) => {
    const next = stages.includes(s) ? stages.filter((x) => x !== s) : [...stages, s];
    return hrefWith(PATH, params, { stage: next.join(",") });
  };

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
        {INV_CATS.map(([cat, ss]) => {
          const n = ss.reduce((a, s) => a + (st[s] ?? 0), 0);
          const on = stages.length === ss.length && ss.every((s) => stages.includes(s));
          return (
            <Link
              key={cat}
              href={hrefWith(PATH, params, { stage: on ? "" : ss.join(",") })}
              className={cn("rounded-lg border p-3", on ? "border-primary bg-primary/5" : "hover:bg-accent/50")}
            >
              <p className="text-muted-foreground text-xs">{cat} inventory</p>
              <p className="text-2xl font-semibold tabular-nums">{n}</p>
              {ss.length > 1 && (
                <p className="text-muted-foreground text-xs">{ss.map((s) => `${s}: ${st[s] ?? 0}`).join(" · ")}</p>
              )}
            </Link>
          );
        })}
      </div>
      <ScreenWidgets counters={false} />
      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
        <div className="sm:w-72">
          <SearchInput placeholder="Search serial, vehicle or location" />
        </div>
        <div className="flex flex-wrap gap-1.5">
          {STAGES.map((s) => (
            <Link
              key={s}
              href={toggle(s)}
              className={cn(
                "rounded-full border px-3 py-1 text-xs",
                stages.includes(s) ? "bg-primary text-primary-foreground border-primary" : "hover:bg-accent",
              )}
            >
              {s}
              <span className="ml-1.5 tabular-nums opacity-70">{chipCounts[s] ?? 0}</span>
            </Link>
          ))}
        </div>
      </div>
      <BulkMove enabled={canWriteDevices(user)}>
        <Card className="py-0">
          <CardContent className="px-0">
            <Table>
              <TableHeader>
                <TableRow>
                  {canWriteDevices(user) && (
                    <TableHead className="w-8">
                      <SelectAll serials={pg.items.map((d) => d.serial)} />
                    </TableHead>
                  )}
                  {["Serial", "Type", "Stage", "Vehicle", "Location", "Repair vendor", "Last movement"].map((h) => (
                    <TableHead key={h}>{h}</TableHead>
                  ))}
                </TableRow>
              </TableHeader>
              <TableBody>
                {pg.items.map((d) => {
                  const mv = lastMove.get(d.serial);
                  const lf = lastLife.get(d.serial);
                  return (
                    <TableRow key={d.serial}>
                      {canWriteDevices(user) && (
                        <TableCell>
                          <SelectBox serial={d.serial} />
                        </TableCell>
                      )}
                      <TableCell>
                        <Link href={`/ds/devices/${encodeURIComponent(d.serial)}`} className="font-mono hover:underline">
                          {d.serial}
                        </Link>
                      </TableCell>
                      <TableCell>{d.type}</TableCell>
                      <TableCell>
                        <StatusBadge status={d.stage} of="device" />
                      </TableCell>
                      <TableCell className="font-mono">{plate(d.vid) || "—"}</TableCell>
                      <TableCell className="text-muted-foreground">
                        {d.location || "—"}
                        {d.stage !== "Installed" && d.notes ? <div className="text-xs">{d.notes as string}</div> : null}
                      </TableCell>
                      <TableCell className="text-muted-foreground">{(d.repairVendor as string) || "—"}</TableCell>
                      <TableCell className="text-muted-foreground text-xs">
                        {mv
                          ? `${mv.from ?? "—"} → ${mv.to ?? "—"} · ${formatIn(mv.at, user.client.timeZone, "dd MMM yyyy")}`
                          : lf
                            ? `${lf.event} · ${formatDay(lf.date.toISOString().slice(0, 10))}`
                            : "—"}
                      </TableCell>
                    </TableRow>
                  );
                })}
                {!pg.items.length && (
                  <TableRow>
                    <TableCell colSpan={7} className="text-muted-foreground py-8 text-center">
                      No devices in this selection
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      </BulkMove>
      <Pagination page={pg.page} pageSize={pg.pageSize} totalCount={pg.total} basePath={PATH} searchParams={params} />
    </div>
  );
}

async function MoveLog({
  user,
  fleet,
}: {
  user: Awaited<ReturnType<typeof requireUser>>;
  fleet: Awaited<ReturnType<typeof loadFleet>>;
}) {
  const db = dbFor(user);
  const since = (days: number) => new Date(Date.now() - days * 864e5);
  const [moves, week, month, toRepair] = await Promise.all([
    db.deviceMove.findMany({ orderBy: { at: "desc" }, take: 500 }),
    db.deviceMove.count({ where: { at: { gte: since(7) } } }),
    db.deviceMove.count({ where: { at: { gte: since(30) } } }),
    db.deviceMove.count({ where: { at: { gte: since(30) }, to: { in: ["Awaiting Repair", "Under Repair"] } } }),
  ]);
  const counters = (
    <div className="num-strip">
      <Kpi label="Moves, last 7 days" value={week} />
      <Kpi label="Moves, last 30 days" value={month} />
      <Kpi label="Sent for repair, 30 days" value={toRepair} tone={toRepair ? "a" : ""} />
      <Kpi label="Devices on the move list" value={new Set(moves.map((m) => m.serial)).size} hint="Latest 500 moves" />
    </div>
  );
  if (!moves.length)
    return (
      <p className="text-muted-foreground rounded-lg border p-6 text-sm">
        Every inventory adjustment (bulk moves, installations, removals, repairs) is logged here with who, when and why.
      </p>
    );
  return (
    <div className="space-y-3">
      {counters}
      <Card className="py-0">
        <CardContent className="px-0">
          <Table>
            <TableHeader>
              <TableRow>
                {["When", "Device", "From", "To", "Vehicle", "Vendor / location", "By", "Reason"].map((h) => (
                  <TableHead key={h}>{h}</TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {moves.map((m) => (
                <TableRow key={m.id}>
                  <TableCell className="text-xs">{formatIn(m.at, user.client.timeZone)}</TableCell>
                  <TableCell>
                    <Link href={`/ds/devices/${encodeURIComponent(m.serial)}`} className="font-mono hover:underline">
                      {m.serial}
                    </Link>
                  </TableCell>
                  <TableCell>
                    <StatusBadge status={m.from} of="device" />
                  </TableCell>
                  <TableCell>
                    <StatusBadge status={m.to} of="device" />
                  </TableCell>
                  <TableCell className="font-mono">{(m.vid && fleet.vmap[m.vid]?.plate) || "—"}</TableCell>
                  <TableCell className="text-muted-foreground">
                    {[m.vendor, m.location].filter(Boolean).join(" · ") || "—"}
                  </TableCell>
                  <TableCell>{m.byName || "—"}</TableCell>
                  <TableCell className="text-muted-foreground max-w-64 whitespace-normal">{m.reason || "—"}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
}

async function RepairTickets({ user }: { user: Awaited<ReturnType<typeof requireUser>> }) {
  const z = await zohoTickets(dbFor(user), "Repair");
  return (
    <ZohoTickets
      title="Device fault tickets from Zoho"
      open={z.open.length}
      closed={z.closed}
      rows={z.rows}
      vehicleHref={(p) => `/ds/fleet/${encodeURIComponent(p.replace(/[^A-Za-z0-9]/g, ""))}`}
    />
  );
}
