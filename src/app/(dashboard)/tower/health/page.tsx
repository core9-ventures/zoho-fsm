import type { Metadata } from "next";
import Link from "next/link";
import { Download } from "lucide-react";
import { day, Empty, Freshness, MAX_ROWS, More, one, PausedNote, Pills, STATE, Tabs, time, VehicleCell, type SP } from "../tower-bits";
import { FleetPulse } from "../fleet-pulse";
import { BackInUse, CameraReview, OutOfUse } from "../tower-controls";
import { Badge } from "@/components/ui/badge";
import { explain } from "@/lib/explain";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { dbFor, requirePagePermission, requireRole, requireUser } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";
import { cameraBotMissing, CAMERA_STATE_LABEL, HEALTH_TABS, inHealthTab, livePicturesReady, VIEW_LABEL, OFFLINE_AGES, offlineAge, TOWER_HOURS, towerIsLive, towerService, towerView, type CameraState, type HealthTab, type TowerVehicleRow } from "@/modules/tower";
import { BotPanel } from "@/components/bots/bot-panel";
import { ScreenWidgets } from "@/components/overview/screen-widgets";

export const metadata: Metadata = { title: "Vehicle health" };
export const dynamic = "force-dynamic";

const RED = "text-red-600 dark:text-red-400";

export default async function TowerHealthPage({ searchParams }: { searchParams: SP }) {
  const sp = await searchParams;
  const user = await requireUser();
  requireRole(user, ["ADMIN", "DISPATCHER"]);
  requirePagePermission(user, "/tower/health");
  const edit = !user.customRoleId || hasPermission(user.permissions, "tower:edit");
  const db = dbFor(user);
  const search = one(sp.search).trim();
  const { filter, client, clients } = await towerView(db, user, one(sp.customer));
  const rows = await towerService.health(db, user, { ...filter, search });

  const tab: HealthTab = HEALTH_TABS.find((t) => t.key === sp.tab)?.key ?? "offline";
  const age = (tab === "offline" && OFFLINE_AGES.find((a) => a.key === sp.age)?.key) || "";
  const query = (over: Record<string, string> = {}) =>
    new URLSearchParams(Object.entries({ tab, customer: clients.length ? (client?.id ?? "") : "", search, age, ...over }).filter(([, v]) => v)).toString();
  const link = (over: Record<string, string>) => `/tower/health?${query(over)}`;
  const live = (vehicle: string) => `/tower/live?${new URLSearchParams({ vehicle, ...(clients.length && client && { customer: client.id }) })}`;
  const count = (t: HealthTab) => rows.filter((r) => inHealthTab(r, t)).length;
  const list = rows.filter((r) => inHealthTab(r, tab) && (!age || offlineAge(r.tower) === age));
  const newest = rows.reduce<Date | null>((a, r) => (r.tower?.checkedAt && (!a || r.tower.checkedAt > a) ? r.tower.checkedAt : a), null);

  return (
    <div className="mx-auto max-w-6xl space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="max-w-2xl">
          <h1 className="text-2xl font-semibold tracking-tight">Vehicle health</h1>
          <p className="text-muted-foreground text-sm">
            Which vehicles are offline, send no alerts, have a blocked camera or a device fault. Offline and not alerting mean more than {TOWER_HOURS} hours.
          </p>
        </div>
        <Button asChild size="sm" variant="outline">
          <a href={`/api/v1/tower/export?${query()}`}>
            <Download /> Export Excel
          </a>
        </Button>
      </div>
      <PausedNote fn="tower-read" />
      <Freshness live={towerIsLive()} at={newest} />
      <Pills
        label="Client"
        items={clients.map((c) => ({ label: c.shortName ?? c.name, href: link({ customer: c.id }), on: client?.id === c.id }))}
      />
      <BotPanel bot="health" />
      <FleetPulse rows={rows} client={client?.name ?? "the fleet"} age={age} link={link} />
      <ScreenWidgets counters={false} />
      <Tabs label="Vehicle health lists" current={tab} tabs={HEALTH_TABS.map((t) => ({ ...t, count: count(t.key), href: link({ tab: t.key, age: "" }) }))} />
      {age && (
        <p className="text-sm">
          Offline <b>{OFFLINE_AGES.find((a) => a.key === age)!.label.toLowerCase()}</b>: {list.length.toLocaleString()} vehicles.{" "}
          <Link href={link({ age: "" })} className="text-primary hover:underline">
            Show all offline
          </Link>
        </p>
      )}
      {tab === "view" && (
        <>
          <PausedNote fn="camera-check" />
          <PausedNote fn="bot-live" />
          <CameraBot rows={rows} />
        </>
      )}
      <Card className="overflow-hidden p-0">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Vehicle</TableHead>
              <TableHead>State</TableHead>
              <TableHead>{tab === "out" ? "Reason" : "Last online"}</TableHead>
              <TableHead className={tab === "fault" || tab === "view" ? "" : "hidden md:table-cell"}>
                {tab === "camera" ? "Camera blocked" : tab === "view" ? "What the bot saw" : tab === "fault" ? "Fault, last 48 hours" : tab === "out" ? "Expected back" : "Last alert"}
              </TableHead>
              <TableHead className="text-right">{edit || tab !== "out" ? "Action" : ""}</TableHead>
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
                  <Badge variant="outline" className={STATE[v.state][1]} {...explain("monitoring", v.state)}>
                    {STATE[v.state][0]}
                  </Badge>
                  {v.tower?.checkError && v.state !== "OUT" && (
                    <p className="text-muted-foreground mt-1 max-w-60 text-xs whitespace-normal">{v.tower.checkError}</p>
                  )}
                </TableCell>
                {tab === "out" ? <OutCells t={v.tower} /> : tab === "view" ? <CameraCells v={v} edit={edit} /> : <SeenCells v={v} camera={tab === "camera"} fault={tab === "fault"} />}
                <TableCell className="text-right">
                  <div className="flex flex-wrap items-center justify-end gap-x-3 gap-y-1">
                    {v.state !== "OUT" && (
                      <Link href={live(v.id)} prefetch={false} className="text-primary text-sm hover:underline">
                        Watch live
                      </Link>
                    )}
                    {edit && (v.state === "OUT" ? <BackInUse vehicleId={v.id} plate={v.plate} /> : <OutOfUse vehicleId={v.id} plate={v.plate} />)}
                  </div>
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

/** How far the bot is today, for the client on the screen. */
function CameraBot({ rows }: { rows: TowerVehicleRow[] }) {
  const missing = cameraBotMissing();
  if (missing.length)
    return (
      <p role="status" className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm">
        The camera bot is not running yet. It still needs {missing.join(" and ")} (Settings, Connections).
      </p>
    );
  const today = new Date(Date.now() + 5 * 3_600_000).toISOString().slice(0, 10);
  const inUse = rows.filter((r) => r.state !== "OUT");
  const notes = new Map<string, number>();
  for (const r of inUse)
    if (r.tower?.cameraDay !== today) {
      const why = r.tower?.cameraNote ?? "Not looked at yet today.";
      notes.set(why, (notes.get(why) ?? 0) + 1);
    }
  return (
    <div className="text-sm">
      <p>
        Once a day the bot takes a live picture from each camera and checks its angle and its lens. Checked today: <b>{inUse.filter((r) => r.tower?.cameraDay === today).length.toLocaleString()}</b> of{" "}
        {inUse.length.toLocaleString()}.
      </p>
      {!livePicturesReady() && (
        <p className="text-amber-700 dark:text-amber-400">Hetu is not connected yet, so the bot uses the pictures of the alerts for now.</p>
      )}
      <ul className="text-muted-foreground text-xs">
        {[...notes].map(([why, n]) => (
          <li key={why}>
            {n.toLocaleString()} not checked: {why}
          </li>
        ))}
      </ul>
    </div>
  );
}

function CameraCells({ v, edit }: { v: TowerVehicleRow; edit: boolean }) {
  return (
    <>
      <TableCell>{v.tower?.lastSeenAt ? time(v.tower.lastSeenAt) : "Not known"}</TableCell>
      <TableCell className="space-y-3 whitespace-normal">
        {v.cameras.map((c) => {
          const src = `/api/v1/tower/camera/${c.id}`;
          const name = VIEW_LABEL[c.view] ?? "Camera";
          return (
            <div key={c.id} className="flex flex-wrap items-start gap-3">
              <a href={src} target="_blank" rel="noreferrer">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={src} alt={`${name} of ${v.plate}`} loading="lazy" className="h-20 w-32 rounded border object-cover" />
              </a>
              <div className="max-w-72 space-y-1">
                <p className="font-medium">
                  {name}: {CAMERA_STATE_LABEL[c.state as CameraState]}
                </p>
                <p>{c.reason}</p>
                <p className="text-muted-foreground text-xs">
                  {c.source === "LIVE" ? "Live picture" : "Alert picture"} of {time(c.takenAt)}. Found {time(c.since)}.
                  {c.review === "RIGHT" ? ` Confirmed by ${c.reviewedByName}.` : ""}
                </p>
                {edit && <CameraReview id={c.id} review={c.review} />}
              </div>
            </div>
          );
        })}
      </TableCell>
    </>
  );
}

function SeenCells({ v, camera, fault }: { v: TowerVehicleRow; camera: boolean; fault: boolean }) {
  const t = v.tower;
  if (fault)
    return (
      <>
        <TableCell>{t?.lastSeenAt ? time(t.lastSeenAt) : "Not known"}</TableCell>
        <TableCell className="whitespace-normal">
          {v.faults.map((f) => (
            <p key={f.type}>
              {f.label}{" "}
              <span className="text-muted-foreground text-xs">
                {f.count.toLocaleString()} time{f.count === 1 ? "" : "s"}. {f.todo}.
              </span>
            </p>
          ))}
        </TableCell>
      </>
    );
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
