import type { Metadata } from "next";
import Link from "next/link";
import { Counters, Empty, ExportExcel, MAX_ROWS, More, one, PausedNote, Pills, Tabs, time, TONE, VehicleCell, type SP } from "../tower-bits";
import { ShiftReview } from "../tower-controls";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { dbFor, requirePagePermission, requireRole, requireUser } from "@/lib/auth";
import { explain } from "@/lib/explain";
import { hasPermission } from "@/lib/permissions";
import { hours, LIMIT_MIN, PICTURE_DAYS, SEEN_LABEL, SHIFT_LABEL, shiftMissing, shiftService, towerView, type ShiftRow, type ShiftState } from "@/modules/tower";

export const metadata: Metadata = { title: "Driver shifts" };
export const dynamic = "force-dynamic";

const PATH = "/tower/shifts";
const DAYS = [
  { key: "1", label: "Last 24 hours" },
  { key: "3", label: "Last 3 days" },
  { key: "7", label: "Last 7 days" },
];
const STATE_TONE: Record<ShiftState, string> = { OVER: TONE.red, CHECK: TONE.amber, SOON: TONE.amber, OK: TONE.green, NONE: TONE.grey };
const TABS = [
  { key: "all", label: "All", has: () => true },
  { key: "over", label: SHIFT_LABEL.OVER, has: (v: ShiftRow) => v.shift.state === "OVER" },
  { key: "check", label: SHIFT_LABEL.CHECK, has: (v: ShiftRow) => v.shift.state === "CHECK" },
  { key: "driving", label: "Driving now", has: (v: ShiftRow) => v.shift.driving },
  { key: "one", label: "One driver seen", has: (v: ShiftRow) => v.shift.seen === "ONE" },
  { key: "unknown", label: "No clear picture", has: (v: ShiftRow) => v.shift.state !== "NONE" && v.shift.seen === "UNKNOWN" },
];

export default async function DriverShiftsPage({ searchParams }: { searchParams: SP }) {
  const sp = await searchParams;
  const user = await requireUser();
  requireRole(user, ["ADMIN", "DISPATCHER"]);
  requirePagePermission(user, PATH);
  const db = dbFor(user);
  const { filter, client, clients, canExport, every } = await towerView(db, user, one(sp.customer));
  const tab = TABS.find((t) => t.key === sp.tab) ?? TABS[0];
  const days = DAYS.find((d) => d.key === sp.days) ?? DAYS[0];
  const search = one(sp.search).trim();
  const now = new Date();
  const from = new Date(now.getTime() - Number(days.key) * 86_400_000);
  const all = await shiftService.list(db, user, filter, from, now);
  const words = search.toLowerCase();
  const list = all.filter((v) => tab.has(v) && (!words || [v.plate, v.transporter].some((x) => x?.toLowerCase().includes(words))));
  const open = all.find((v) => v.id === one(sp.vehicle));
  const edit = !user.customRoleId || hasPermission(user.permissions, "tower:edit");
  const missing = shiftMissing();
  const readTo = all.reduce<Date | null>((a, v) => (v.tower?.shiftReadTo && (!a || v.tower.shiftReadTo > a) ? v.tower.shiftReadTo : a), null);
  const params = { tab: tab.key, days: days.key, search, customer: clients.length ? (client?.id ?? "") : "" };
  const link = (over: Record<string, string>) => `${PATH}?${new URLSearchParams(Object.entries({ ...params, ...over }).filter(([, x]) => x))}`;
  const count = (key: string) => all.filter(TABS.find((t) => t.key === key)!.has).length;

  return (
    <div className="mx-auto max-w-6xl space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="max-w-2xl">
          <h1 className="text-2xl font-semibold tracking-tight">Driver shifts</h1>
          <p className="text-muted-foreground text-sm">
            Primary vehicles need two drivers on board and a change at the wheel every {LIMIT_MIN / 60} hours. The bot measures the driving time and compares the
            driver before and after each stop.
          </p>
        </div>
        {canExport && <ExportExcel report="shifts" params={{ days: days.key, customer: params.customer }} all={every.length > 1} />}
      </div>
      <PausedNote fn="shift-check" />
      <PausedNote fn="bot-live" />
      {missing.times && <Notice text="Driving time is not read here, because no DriveSense database is connected (Settings, Connections)." />}
      {missing.faces.length > 0 && <Notice text={`Drivers are not compared yet. The bot still needs ${missing.faces.join(" and ")} (Settings, Connections).`} />}
      {!missing.times && all.length > 0 &&
        (readTo ? (
          <p className="text-muted-foreground text-xs">Driving read up to {time(readTo)}, every 10 minutes</p>
        ) : (
          <Notice text="The first reading has not finished yet. It runs every 10 minutes." />
        ))}
      <Pills label="Client" items={clients.map((c) => ({ label: c.shortName ?? c.name, href: link({ customer: c.id }), on: client?.id === c.id }))} />
      <Pills label="Period" items={DAYS.map((d) => ({ label: d.label, href: link({ days: d.key }), on: d.key === days.key }))} />
      <Counters
        items={[
          {
            label: "Primary vehicles",
            value: all.length,
            hint: `${all.filter((v) => v.shift.state !== "NONE").length.toLocaleString()} drove in this period`,
            href: link({ tab: "all" }),
          },
          { label: "Driving now", value: count("driving"), hint: "Moved in the last 20 minutes", href: link({ tab: "driving" }) },
          { label: SHIFT_LABEL.OVER, value: count("over"), hint: "Same driver, no change", href: link({ tab: "over" }), tone: "text-red-600 dark:text-red-400" },
          {
            label: SHIFT_LABEL.CHECK,
            value: count("check"),
            hint: "Over 4 hours, change not seen",
            href: link({ tab: "check" }),
            tone: "text-amber-600 dark:text-amber-400",
          },
          { label: "One driver seen", value: count("one"), hint: "No second driver in the pictures", href: link({ tab: "one" }) },
        ]}
      />
      {open && <Detail v={open} edit={edit} close={link({})} from={from} now={now} />}
      <Tabs
        label="Driver shift lists"
        current={tab.key}
        tabs={TABS.map((t) => ({ key: t.key, label: t.label, count: count(t.key), href: link({ tab: t.key }) }))}
      />
      <Card className="overflow-hidden p-0">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Vehicle</TableHead>
              <TableHead>Status</TableHead>
              <TableHead className="hidden min-w-56 md:table-cell">Driving, {days.label.toLowerCase()}</TableHead>
              <TableHead>Longest without a change</TableHead>
              <TableHead className="hidden sm:table-cell">Drivers</TableHead>
              <TableHead className="text-right">Action</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {list.length === 0 && (
              <Empty
                cols={6}
                text={
                  search ? "Nothing matches the search." : all.length ? "No vehicles in this list." : "This client has no Primary vehicles in the fleets you picked."
                }
              />
            )}
            {list.slice(0, MAX_ROWS).map((v) => (
              <TableRow key={v.id}>
                <VehicleCell v={v} />
                <TableCell>
                  <State v={v} />
                  {v.shift.driving && <p className="text-muted-foreground mt-1 text-xs">Driving now</p>}
                </TableCell>
                <TableCell className="hidden md:table-cell">
                  <Line v={v} from={from} now={now} />
                  <p className="text-muted-foreground mt-1 text-xs">{hours(v.shift.total)} in total</p>
                </TableCell>
                <TableCell className="tabular-nums">
                  {v.shift.state === "NONE" ? "None" : hours(v.shift.state === "OVER" ? v.shift.sure : v.shift.most)}
                </TableCell>
                <TableCell className="hidden sm:table-cell">{v.shift.state === "NONE" ? "" : SEEN_LABEL[v.shift.seen]}</TableCell>
                <TableCell className="text-right">
                  {v.drives.length > 0 && (
                    <Link href={link({ vehicle: v.id })} className="text-primary text-sm hover:underline">
                      Open
                    </Link>
                  )}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </Card>
      <More total={list.length} />
      <p className="text-muted-foreground text-xs">
        The bot only says if it is the same person or not. The comparison runs on this server, and no names or face data are kept. Pictures are encrypted and deleted after{" "}
        {PICTURE_DAYS} days. The bot can be wrong, so look at the pictures before you act.
      </p>
    </div>
  );
}

function Notice({ text }: { text: string }) {
  return (
    <p role="status" className={`rounded-lg border px-3 py-2 text-sm ${TONE.amber}`}>
      {text}
    </p>
  );
}

function State({ v }: { v: ShiftRow }) {
  return (
    <Badge variant="outline" className={STATE_TONE[v.shift.state]} {...explain("shift", v.shift.state)}>
      {SHIFT_LABEL[v.shift.state]}
    </Badge>
  );
}

/** The driving over time. A dark line marks a new driver; red is one driver over the limit, amber is not confirmed. */
function Line({ v, from, now }: { v: ShiftRow; from: Date; now: Date }) {
  const span = now.getTime() - from.getTime();
  const at = (d: Date) => Math.min(100, Math.max(0, ((d.getTime() - from.getTime()) / span) * 100));
  return (
    <div className="bg-muted relative h-4 overflow-hidden rounded" role="img" aria-label={`${v.drives.length} drives, ${hours(v.shift.total)} in total`}>
      {v.drives.map((d) => (
        <span
          key={d.id}
          title={`${time(d.startAt)}: ${hours(d.minutes)}`}
          className={`absolute inset-y-0 ${d.sure > LIMIT_MIN ? "bg-red-500" : d.most > LIMIT_MIN ? "bg-amber-500" : "bg-primary/70"} ${
            d.change === "CHANGED" ? "border-foreground border-l-2" : ""
          }`}
          style={{ left: `${at(d.startAt)}%`, width: `${Math.max(0.6, at(d.endAt) - at(d.startAt))}%` }}
        />
      ))}
    </div>
  );
}

const CHANGE_TEXT: Record<string, string> = { SAME: "Same driver as before", CHANGED: "Another driver", UNSURE: "Not clear who drives" };

function Detail({ v, edit, close, from, now }: { v: ShiftRow; edit: boolean; close: string; from: Date; now: Date }) {
  return (
    <Card className="gap-4 p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-lg font-semibold">{v.plate}</h2>
            <State v={v} />
          </div>
          <p className="text-muted-foreground text-sm">
            {[v.transporter, `${hours(v.shift.total)} driving`, SEEN_LABEL[v.shift.seen]].filter(Boolean).join(" · ")}
          </p>
        </div>
        <Link href={close} className="text-primary text-sm hover:underline">
          Close
        </Link>
      </div>
      <Line v={v} from={from} now={now} />
      <ol aria-label={`Drives of ${v.plate}, newest first`} className="max-h-[32rem] divide-y overflow-y-auto">
        {[...v.drives].reverse().map((d) => {
          const src = `/api/v1/tower/shift/${d.id}`;
          return (
            <li key={d.id} className="flex flex-wrap items-start gap-3 py-3">
              {d.picture ? (
                <a href={src} target="_blank" rel="noreferrer">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={src} alt={`Driver of ${v.plate}, ${time(d.pictureAt ?? d.startAt)}`} loading="lazy" className="h-20 w-32 rounded border object-cover" />
                </a>
              ) : (
                <div className="text-muted-foreground flex h-20 w-32 items-center justify-center rounded border border-dashed px-2 text-center text-xs">No picture</div>
              )}
              <div className="min-w-0 flex-1 basis-48 space-y-1 text-sm">
                <p className="font-medium">
                  {time(d.startAt)}, {hours(d.minutes)}
                </p>
                <p>
                  {d.change
                    ? CHANGE_TEXT[d.change]
                    : d.rested
                      ? "First drive after a long rest"
                      : d.checkedAt
                        ? "Nothing before it to compare with"
                        : "Waiting for a picture"}
                  {(d.people ?? 0) > 1 ? `. ${d.people} people in the cabin` : ""}
                </p>
                <p className={d.most > LIMIT_MIN ? "text-red-700 dark:text-red-300" : "text-muted-foreground"}>
                  {d.sure === d.most ? `${hours(d.most)} without a change` : `${hours(d.sure)} to ${hours(d.most)} without a change`}
                </p>
                {(d.note || d.reviewedByName) && (
                  <p className="text-muted-foreground text-xs">{[d.note, d.reviewedByName && `Set by ${d.reviewedByName}.`].filter(Boolean).join(" ")}</p>
                )}
              </div>
              {edit && !d.rested && <ShiftReview id={d.id} change={d.reviewedAt ? d.change : null} />}
            </li>
          );
        })}
      </ol>
    </Card>
  );
}
