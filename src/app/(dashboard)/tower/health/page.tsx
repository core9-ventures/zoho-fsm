import type { Metadata } from "next";
import { Download } from "lucide-react";
import { Counters, day, Empty, Freshness, MAX_ROWS, More, one, Pills, STATE, Tabs, time, VehicleCell, type SP } from "../tower-bits";
import { FleetPulse } from "../fleet-pulse";
import { BackInUse, OutOfUse } from "../tower-controls";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { dbFor, requirePagePermission, requireRole, requireUser } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";
import { ndSourceIsLive } from "@/modules/nd";
import { HEALTH_TABS, inHealthTab, TOWER_HOURS, towerService, type HealthTab, type TowerVehicleRow } from "@/modules/tower";
import { ScreenWidgets } from "@/components/overview/screen-widgets";

export const metadata: Metadata = { title: "Vehicle health · Control tower" };
export const dynamic = "force-dynamic";

const RED = "text-red-600 dark:text-red-400";
const AMBER = "text-amber-600 dark:text-amber-400";

export default async function TowerHealthPage({ searchParams }: { searchParams: SP }) {
  const sp = await searchParams;
  const user = await requireUser();
  requireRole(user, ["ADMIN", "DISPATCHER"]);
  requirePagePermission(user, "/tower/health");
  const edit = !user.customRoleId || hasPermission(user.permissions, "tower:edit");
  const db = dbFor(user);
  const customerId = one(sp.customer);
  const search = one(sp.search).trim();
  const [rows, customers] = await Promise.all([towerService.health(db, user, { customerId, search }), towerService.customers(db, user)]);

  const tab: HealthTab = HEALTH_TABS.find((t) => t.key === sp.tab)?.key ?? "offline";
  const query = (over: Record<string, string> = {}) =>
    new URLSearchParams(Object.entries({ tab, customer: customerId, search, ...over }).filter(([, v]) => v)).toString();
  const link = (over: Record<string, string>) => `/tower/health?${query(over)}`;
  const count = (t: HealthTab) => rows.filter((r) => inHealthTab(r, t)).length;
  const list = rows.filter((r) => inHealthTab(r, tab));
  const newest = rows.reduce<Date | null>((a, r) => (r.tower?.checkedAt && (!a || r.tower.checkedAt > a) ? r.tower.checkedAt : a), null);

  return (
    <div className="mx-auto max-w-6xl space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="max-w-2xl">
          <h1 className="text-2xl font-semibold tracking-tight">Vehicle health</h1>
          <p className="text-muted-foreground text-sm">
            Which vehicles are offline, send no alerts or have a blocked camera. Offline and not alerting mean more than {TOWER_HOURS} hours.
          </p>
        </div>
        <Button asChild size="sm" variant="outline">
          <a href={`/api/v1/tower/export?${query()}`}>
            <Download /> Excel
          </a>
        </Button>
      </div>
      <Freshness live={ndSourceIsLive()} at={newest} />
      <Pills
        label="Client"
        items={[{ id: "", name: "All clients", shortName: null }, ...customers].map((c) => ({
          label: c.shortName ?? c.name,
          href: link({ customer: c.id }),
          on: customerId === c.id,
        }))}
      />
      <FleetPulse rows={rows} link={(t) => link({ tab: t })} />
      <Counters
        items={[
          { label: "Online", value: count("online"), hint: `of ${rows.length.toLocaleString()} vehicles`, href: link({ tab: "online" }) },
          { label: "Offline", value: count("offline"), hint: `No signal for ${TOWER_HOURS} hours`, href: link({ tab: "offline" }), tone: RED },
          { label: "Not alerting", value: count("silent"), hint: "Online, but no alerts", href: link({ tab: "silent" }), tone: AMBER },
          { label: "Camera blocked", value: count("camera"), hint: `In the last ${TOWER_HOURS} hours`, href: link({ tab: "camera" }), tone: AMBER },
          { label: "Not in DriveSense", value: count("missing"), hint: "Number not known there", href: link({ tab: "missing" }) },
        ]}
      />
      <ScreenWidgets counters={false} />
      <Tabs label="Vehicle health lists" current={tab} tabs={HEALTH_TABS.map((t) => ({ ...t, count: count(t.key), href: link({ tab: t.key }) }))} />
      <Card className="overflow-hidden p-0">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Vehicle</TableHead>
              <TableHead>State</TableHead>
              <TableHead>{tab === "out" ? "Reason" : "Last online"}</TableHead>
              <TableHead className="hidden md:table-cell">
                {tab === "camera" ? "Camera blocked" : tab === "out" ? "Expected back" : "Last alert"}
              </TableHead>
              <TableHead className="text-right">{edit ? "Action" : ""}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {list.length === 0 && (
              <Empty
                cols={5}
                text={search ? "Nothing matches the search." : rows.length === 0 ? "No vehicles in the register yet." : "No vehicles in this list."}
              />
            )}
            {list.slice(0, MAX_ROWS).map((v) => (
              <TableRow key={v.id}>
                <VehicleCell v={v} />
                <TableCell>
                  <Badge variant="outline" className={STATE[v.state][1]}>
                    {STATE[v.state][0]}
                  </Badge>
                  {v.tower?.checkError && v.state !== "OUT" && (
                    <p className="text-muted-foreground mt-1 max-w-60 text-xs whitespace-normal">{v.tower.checkError}</p>
                  )}
                </TableCell>
                {tab === "out" ? <OutCells t={v.tower} /> : <SeenCells v={v} camera={tab === "camera"} />}
                <TableCell className="text-right">
                  {edit && (v.state === "OUT" ? <BackInUse vehicleId={v.id} plate={v.plate} /> : <OutOfUse vehicleId={v.id} plate={v.plate} />)}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </Card>
      <More total={list.length} />
    </div>
  );
}

function SeenCells({ v, camera }: { v: TowerVehicleRow; camera: boolean }) {
  const t = v.tower;
  const lastAlert = t?.lastAlertAt ? time(t.lastAlertAt) : t?.alertsReadAt ? "None seen" : "Not known";
  return (
    <>
      <TableCell>{t?.lastSeenAt ? time(t.lastSeenAt) : v.state === "OFFLINE" ? "Never online" : "Not known"}</TableCell>
      <TableCell className="hidden md:table-cell">
        {camera ? `${v.blocked} time${v.blocked === 1 ? "" : "s"}${v.blockedAt ? `, last ${time(v.blockedAt)}` : ""}` : lastAlert}
      </TableCell>
    </>
  );
}

function OutCells({ t }: { t: TowerVehicleRow["tower"] }) {
  const today = new Date(Date.now() + 5 * 3_600_000).toISOString().slice(0, 10);
  const late = !!t?.outUntil && t.outUntil.toISOString().slice(0, 10) < today;
  return (
    <>
      <TableCell className="max-w-72 whitespace-normal">
        <p>{t?.outReason}</p>
        <p className="text-muted-foreground text-xs">{[t?.outAt && `Since ${time(t.outAt)}`, t?.outByName].filter(Boolean).join(" · ")}</p>
      </TableCell>
      <TableCell className={`hidden md:table-cell ${late ? RED : ""}`}>
        {t?.outUntil ? `${day(t.outUntil)}${late ? " (late)" : ""}` : "Not given"}
      </TableCell>
    </>
  );
}
