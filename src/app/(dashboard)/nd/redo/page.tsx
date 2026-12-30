import type { Metadata } from "next";
import Link from "next/link";
import { IdleList, UploadVehicles } from "./idle-list";
import { AddDevices, CheckNow, RuleSettings, TakeOff, TaskButtons } from "./redo-controls";
import { SearchInput } from "@/components/data-table/search-input";
import { Badge } from "@/components/ui/badge";
import { explain } from "@/lib/explain";
import { Card } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { dbFor, requirePagePermission, requireRole, requireUser } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";
import { ND_LEAVE_DAYS, ND_TRIP_HISTORY_DAYS, ndFixedService, ndIdleService, ndSourceIsLive, offlineDays, siteName, vehicleKey } from "@/modules/nd";
import { BotPanel } from "@/components/bots/bot-panel";
import { ScreenWidgets } from "@/components/overview/screen-widgets";

export const metadata: Metadata = { title: "Device recovery · ND" };
export const dynamic = "force-dynamic";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;
type Device = {
  vehicleNo: string;
  deviceId: string;
  liveDeviceId: string | null;
  site: string | null;
  transporter: string | null;
  lastSeenAt: Date | null;
  installedOn: Date | null;
  createdAt: Date;
};

const TABS = ["redo", "removal", "idle", "devices", "history"] as const;
const LIST_NAME: Record<(typeof TABS)[number], string> = { redo: "Redo", removal: "Removal", idle: "Installed, no trips", devices: "All permanent devices", history: "History" };
const MAX_ROWS = 300;

const time = (d: Date) =>
  d.toLocaleString("en-GB", { timeZone: "Asia/Karachi", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
const day = (d: Date) => d.toLocaleDateString("en-GB", { timeZone: "UTC", day: "numeric", month: "short", year: "numeric" });

const TONE = {
  red: "border-red-500/40 bg-red-500/10 text-red-700 dark:text-red-300",
  amber: "border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300",
  green: "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
  grey: "text-muted-foreground",
};
const STAGE: Record<string, [string, string]> = {
  OK: ["Working", TONE.green],
  REDO: ["Needs redo", TONE.amber],
  REMOVAL: ["Needs removal", TONE.red],
  NOT_FOUND: ["Not found", TONE.grey],
  WAITING: ["Not checked yet", TONE.grey],
};
const STATUS: Record<string, string> = { OPEN: "Open", STARTED: "Started", FIXED: "Fixed, waiting to see it online" };
const REASON: Record<string, string> = {
  BACK_ONLINE: "Back online",
  REMOVED: "Device removed",
  TO_REMOVAL: "Moved to removal",
  TAKEN_OFF: "Taken off the list",
  BACK_ON_TRIPS: "On trips again",
};

export default async function NdRedoPage({ searchParams }: { searchParams: SearchParams }) {
  const sp = await searchParams;
  const user = await requireUser();
  requireRole(user, ["ADMIN", "DISPATCHER"]);
  requirePagePermission(user, "/nd/redo");
  const can = (p: "nd:create" | "nd:edit") => !user.customRoleId || hasPermission(user.permissions, p);
  const [{ rule, people, devices, tasks, closed }, idle] = await Promise.all([ndFixedService.overview(dbFor(user)), ndIdleService.overview(dbFor(user))]);

  const tab = TABS.find((t) => t === sp.tab) ?? "redo";
  const search = typeof sp.search === "string" ? sp.search.trim().toLowerCase() : "";
  const matches = (d: Device) =>
    !search || [d.vehicleNo, d.deviceId, d.site ?? "", d.transporter ?? ""].some((v) => v.toLowerCase().includes(search));
  const link = (t: string) => `/nd/redo?${new URLSearchParams({ tab: t, ...(search && { search }) })}`;

  const redo = tasks.filter((t) => t.kind === "REDO");
  const removal = tasks.filter((t) => t.kind === "REMOVAL");
  const working = devices.filter((d) => d.stage === "OK").length;
  const look = devices.filter((d) => d.stage === "NOT_FOUND" || d.checkError).length;
  const newest = devices.reduce<Date | null>((a, d) => (d.checkedAt && (!a || d.checkedAt > a) ? d.checkedAt : a), null);

  const counters = [
    { label: "Permanent devices", value: devices.length, hint: `${working} working`, tab: "devices", tone: "" },
    { label: "Needs redo", value: redo.length, hint: `Offline more than ${rule.redoDays} days`, tab: "redo", tone: redo.length ? "text-amber-600 dark:text-amber-400" : "" },
    { label: "Needs removal", value: removal.length, hint: `Offline more than ${rule.removalDays} days`, tab: "removal", tone: removal.length ? "text-red-600 dark:text-red-400" : "" },
    {
      label: "Installed, no trips",
      value: idle.waiting.length,
      hint: idle.unread ? "Trips not read yet" : `No trip for more than ${rule.redoDays} days`,
      tab: "idle",
      tone: idle.waiting.length ? "text-amber-600 dark:text-amber-400" : "",
    },
    { label: "Could not be read", value: look, hint: "Not counted as offline", tab: "devices", tone: "" },
  ];

  const queue = (tab === "removal" ? removal : redo).filter((t) => matches(t.device));
  const list = devices.filter(matches);
  const past = closed.filter((t) => matches(t.device));
  const parked = idle.waiting.filter((r) => !search || [r.vehicleNo, r.deviceId, r.fleet ?? ""].some((v) => v.toLowerCase().includes(search)));
  const total = tab === "idle" ? parked.length : tab === "devices" ? list.length : tab === "history" ? past.length : queue.length;

  return (
    <div className="mx-auto max-w-6xl space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="max-w-2xl">
          <h1 className="text-2xl font-semibold tracking-tight">Device recovery</h1>
          <p className="text-muted-foreground text-sm">
            Permanent devices that went offline, and devices on vehicles that make no trips.{" "}
            {ndSourceIsLive()
              ? "Checked every hour with DriveSense and Hetu."
              : "Sample data: DriveSense is not connected here, so nothing is checked by itself."}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-muted-foreground text-xs">{newest ? `Last check ${time(newest)}` : "Not checked yet"}</span>
          {can("nd:edit") && <CheckNow disabled={devices.length === 0 && idle.total === 0} />}
          {user.role === "ADMIN" && can("nd:edit") && (
            <RuleSettings rule={rule} people={people.map((p) => ({ id: p.id, fullName: p.fullName, roleTitle: p.roleTitle }))} />
          )}
          {can("nd:create") && (tab === "idle" ? <UploadVehicles /> : <AddDevices />)}
        </div>
      </div>

      <BotPanel bot="nd" />
      <div className="num-strip" aria-label="Counts">
        {counters.map((c) => (
          <Link key={c.label} href={link(c.tab)} className="bg-card hover:border-primary/60 rounded-lg border px-4 py-3 transition-colors">
            <p className="text-muted-foreground text-xs">{c.label}</p>
            <p className={`ds-num text-2xl font-semibold tabular-nums ${c.tone}`}>{c.value.toLocaleString()}</p>
            <p className="text-muted-foreground text-xs">{c.hint}</p>
          </Link>
        ))}
      </div>
      <ScreenWidgets counters={false} />

      <div className="flex flex-wrap items-end justify-between gap-2 border-b">
        {/* On a computer the menu on the left has these lists. */}
        <h2 className="hidden py-2 font-semibold md:block">
          {LIST_NAME[tab]} <span className="text-muted-foreground ml-1 text-sm font-normal tabular-nums">{total.toLocaleString()}</span>
        </h2>
        <nav aria-label="Device recovery lists" className="flex max-w-full gap-1 overflow-x-auto overflow-y-hidden md:hidden">
          {(
            [
              ["redo", "Redo", redo.length],
              ["removal", "Removal", removal.length],
              ["idle", "Installed, no trips", idle.waiting.length],
              ["devices", "All permanent devices", devices.length],
              ["history", "History", null],
            ] as const
          ).map(([key, label, count]) => (
            <Link
              key={key}
              href={link(key)}
              aria-current={tab === key ? "page" : undefined}
              className={`-mb-px border-b-2 px-3 py-2 text-sm font-medium whitespace-nowrap transition-colors ${
                tab === key ? "border-primary text-foreground" : "text-muted-foreground hover:text-foreground border-transparent"
              }`}
            >
              {label}
              {count !== null && <span className="text-muted-foreground ml-1.5 text-xs tabular-nums">{count}</span>}
            </Link>
          ))}
        </nav>
        <div className="pb-2">
          <SearchInput placeholder="Search vehicle, device, plant" />
        </div>
      </div>

      {tab === "idle" && (
        <p className="text-muted-foreground max-w-3xl text-sm">
          Devices installed more than {rule.installedDays} days ago, on vehicles with no trip for more than {rule.redoDays} days. Take the device out, or say that
          it is permanent. Leave for now hides it for {ND_LEAVE_DAYS} days.
          {idle.total > 0 &&
            (idle.unread
              ? ` ${idle.unread.toLocaleString()} of ${idle.total.toLocaleString()} vehicles are still waiting for their trips from DriveSense; ${idle.installedLong.toLocaleString()} are installed long enough to be checked.`
              : ` ${idle.total.toLocaleString()} vehicles followed${idle.readTo ? `, trips read up to ${time(idle.readTo)}` : ""}.`)}
        </p>
      )}

      <Card className="overflow-hidden p-0">
        {tab === "idle" && (
          <IdleList
            canEdit={can("nd:edit")}
            empty={
              !idle.total
                ? "No vehicle list yet. Download Vehicle Information from DriveSense and upload it with the button above."
                : search
                  ? "Nothing matches the search."
                  : idle.unread
                    ? "The trips are not read yet. This list fills by itself once DriveSense is connected."
                    : "Every device that was installed long ago is on trips."
            }
            rows={parked.slice(0, MAX_ROWS).map((r) => ({
              id: r.id,
              vehicle: r.vehicleNo,
              device: r.deviceId,
              fleet: r.fleet ?? "Not given",
              installed: r.installedOn ? day(r.installedOn) : "Date not given",
              installedAgo: r.installed === null ? "" : `${r.installed} days ago`,
              idle: `${r.atLeast ? "More than " : ""}${r.idle} days`,
              lastTrip: r.lastTripAt ? `Last trip ${day(r.lastTripAt)}` : r.atLeast ? `None in the last ${ND_TRIP_HISTORY_DAYS} days` : "None since it was installed",
              online: r.seenCheckedAt ? (r.lastSeenAt ? time(r.lastSeenAt) : "Never") : "Not read yet",
              long: r.state === "LONG",
            }))}
          />
        )}
        {(tab === "redo" || tab === "removal") && (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Vehicle</TableHead>
                <TableHead>Offline for</TableHead>
                <TableHead className="hidden md:table-cell">Plant and transporter</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="text-right">{can("nd:edit") ? "Action" : ""}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {queue.length === 0 && (
                <Empty
                  cols={5}
                  text={
                    devices.length === 0
                      ? "No permanent devices yet. Add them with the button above."
                      : search
                        ? "Nothing matches the search."
                        : tab === "redo"
                          ? "No device needs a redo."
                          : "No device needs removal."
                  }
                />
              )}
              {queue.slice(0, MAX_ROWS).map((t) => (
                <TableRow key={t.id}>
                  <VehicleCell d={t.device} />
                  {t.device.permanent ? <OfflineCell d={t.device} tone={tab === "removal" ? "text-red-700 dark:text-red-300" : "text-amber-700 dark:text-amber-300"} /> : <NoTripsCell days={t.offlineDays} />}
                  <PlaceCell d={t.device} />
                  <TableCell>
                    <p>{STATUS[t.status] ?? t.status}</p>
                    <p className="text-muted-foreground text-xs">
                      Since {time(t.openedAt)}
                      {t.byName ? ` · ${t.byName}` : ""}
                    </p>
                    {t.note && <p className="text-muted-foreground max-w-60 text-xs break-words whitespace-normal">{t.note}</p>}
                  </TableCell>
                  <TableCell>{can("nd:edit") && <TaskButtons id={t.id} kind={t.kind} status={t.status} vehicle={t.device.vehicleNo} />}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}

        {tab === "devices" && (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Vehicle</TableHead>
                <TableHead>State</TableHead>
                <TableHead>Offline for</TableHead>
                <TableHead className="hidden md:table-cell">Plant and transporter</TableHead>
                <TableHead className="hidden lg:table-cell">Installed on</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {list.length === 0 && (
                <Empty cols={6} text={search ? "Nothing matches the search." : "No permanent devices yet. Add them with the button above."} />
              )}
              {list.slice(0, MAX_ROWS).map((d) => {
                const [label, tone] = STAGE[d.stage] ?? [d.stage, TONE.grey];
                return (
                  <TableRow key={d.id}>
                    <VehicleCell d={d} />
                    <TableCell>
                      <Badge variant="outline" className={tone} {...explain("fixedDevice", d.stage)}>
                        {label}
                      </Badge>
                      {d.checkError && <p className="text-muted-foreground mt-1 max-w-60 text-xs whitespace-normal">{d.checkError}</p>}
                    </TableCell>
                    {d.stage === "WAITING" || d.stage === "NOT_FOUND" ? <TableCell className="text-muted-foreground">Not known</TableCell> : <OfflineCell d={d} />}
                    <PlaceCell d={d} />
                    <TableCell className="hidden lg:table-cell">{d.installedOn ? day(d.installedOn) : "Not given"}</TableCell>
                    <TableCell className="text-right">{can("nd:edit") && <TakeOff id={d.id} name={d.vehicleNo || `device ${d.deviceId}`} />}</TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        )}

        {tab === "history" && (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Vehicle</TableHead>
                <TableHead>Task</TableHead>
                <TableHead>Result</TableHead>
                <TableHead className="hidden sm:table-cell">Opened</TableHead>
                <TableHead>Closed</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {past.length === 0 && <Empty cols={5} text={search ? "Nothing matches the search." : "No closed tasks yet."} />}
              {past.map((t) => (
                <TableRow key={t.id}>
                  <VehicleCell d={t.device} />
                  <TableCell>
                    <p>{t.kind === "REDO" ? "Redo" : "Removal"}</p>
                    <p className="text-muted-foreground text-xs">{t.device.permanent ? "offline" : "no trips for"} {t.offlineDays} days</p>
                  </TableCell>
                  <TableCell>
                    <p>{REASON[t.closeReason ?? ""] ?? "Closed"}</p>
                    <p className="text-muted-foreground max-w-60 text-xs break-words whitespace-normal">
                      {t.byName ?? "By the bot"}
                      {t.note ? ` · ${t.note}` : ""}
                    </p>
                  </TableCell>
                  <TableCell className="hidden sm:table-cell">{time(t.openedAt)}</TableCell>
                  <TableCell>{t.closedAt && time(t.closedAt)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </Card>
      {total > MAX_ROWS && (
        <p className="text-muted-foreground text-sm">
          Showing the first {MAX_ROWS} of {total.toLocaleString()}. Search to find the others.
        </p>
      )}
    </div>
  );
}

function Empty({ cols, text }: { cols: number; text: string }) {
  return (
    <TableRow>
      <TableCell colSpan={cols} className="text-muted-foreground py-10 text-center whitespace-normal">
        {text}
      </TableCell>
    </TableRow>
  );
}

function VehicleCell({ d }: { d: Device }) {
  const changed = d.deviceId && d.liveDeviceId && vehicleKey(d.deviceId) !== vehicleKey(d.liveDeviceId);
  return (
    <TableCell>
      <p className="font-medium">{d.vehicleNo || "Vehicle not known yet"}</p>
      <p className="text-muted-foreground text-xs">{d.deviceId || d.liveDeviceId ? `Device ${d.deviceId || d.liveDeviceId}` : "No device number"}</p>
      {changed && <p className="text-xs text-amber-700 dark:text-amber-300">DriveSense shows device {d.liveDeviceId}</p>}
    </TableCell>
  );
}

function OfflineCell({ d, tone = "" }: { d: Device; tone?: string }) {
  const days = offlineDays(d);
  return (
    <TableCell>
      <p className={`font-medium tabular-nums ${tone}`}>{days === 0 ? "Less than a day" : `${days} day${days === 1 ? "" : "s"}`}</p>
      <p className="text-muted-foreground text-xs">
        {d.lastSeenAt ? `Last online ${time(d.lastSeenAt)}` : `Never online, counted from ${d.installedOn ? "installation" : "the day it was added"}`}
      </p>
    </TableCell>
  );
}

function NoTripsCell({ days }: { days: number }) {
  return (
    <TableCell>
      <p className="font-medium text-red-700 tabular-nums dark:text-red-300">{days} days</p>
      <p className="text-muted-foreground text-xs">Without a trip when it was sent here</p>
    </TableCell>
  );
}

function PlaceCell({ d }: { d: Device }) {
  return (
    <TableCell className="hidden md:table-cell">
      <p>{d.site ? siteName(d.site) : "Plant not given"}</p>
      {d.transporter && <p className="text-muted-foreground text-xs">{d.transporter}</p>}
    </TableCell>
  );
}
