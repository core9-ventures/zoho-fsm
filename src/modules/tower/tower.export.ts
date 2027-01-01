import type { SheetSpec } from "@/lib/excel";
import { formatIn } from "@/lib/tz";
import { CAMERA_STATE_LABEL, VIEW_LABEL, type CameraState } from "./camera.rules";
import { CHANGES, LIMIT_MIN, SEEN_LABEL, SHIFT_LABEL, SHIFT_STATES, type Change } from "./shift.rules";
import type { ShiftRow } from "./shift.service";
import { HEALTH_TABS, inHealthTab, OFFLINE_AGES, offlineAge, type HealthState, type HealthTab } from "./tower.rules";
import type { TowerVehicleRow } from "./tower.service";

/**
 * The Excel files of Vehicle health and Driver shifts. With several clients in one file, each client has sheets of its
 * own, so the vehicles of two clients never stand in one list. Times are in Pakistan time.
 */
type Cell = string | number | null;
/** `fleets`: the ones picked at the top; empty = all. */
export type ClientRows<T> = { name: string; fleets: string[]; rows: T[] };

const time = (d: Date | null | undefined) => (d ? formatIn(d, "Asia/Karachi", "yyyy-MM-dd HH:mm") : "");
const inHours = (min: number) => Math.round(min / 6) / 10;

export const HEALTH_STATE_LABEL: Record<HealthState, string> = {
  WORKING: "Working",
  SILENT: "Not alerting",
  OFFLINE: "Offline",
  NOT_FOUND: "Not in DriveSense",
  WAITING: "Not read yet",
  OUT: "Out of use",
};

/** Excel allows 31 characters, no \ / ? * [ ] : and no name twice, whatever its capital letters. */
export function sheetNamer() {
  const used = new Set<string>();
  return (wanted: string) => {
    const clean = wanted.replace(/[\\/?*[\]:]/g, " ").replace(/\s+/g, " ").trim().replace(/^'+|'+$/g, "") || "Sheet";
    for (let i = 1; ; i++) {
      const end = i > 1 ? ` ${i}` : "";
      const name = clean.slice(0, 31 - end.length).trim() + end;
      if (used.has(name.toLowerCase())) continue;
      used.add(name.toLowerCase());
      return name;
    }
  };
}

/** One column per client, so their numbers can be compared without mixing them. */
function summary<T>(clients: ClientRows<T>[], lines: [string, (rows: T[]) => Cell][]): SheetSpec {
  return {
    name: "Summary",
    headers: ["Number", ...clients.map((c) => c.name)],
    widths: [38, ...clients.map(() => 22)],
    rows: [["Fleets", ...clients.map((c) => c.fleets.join(", ") || "All")], ...lines.map(([label, of]): Cell[] => [label, ...clients.map((c) => of(c.rows))])],
  };
}

const newest = (dates: (Date | null | undefined)[]) => dates.reduce<Date | null>((a, d) => (d && (!a || d > a) ? d : a), null);

const HEALTH_HEADERS = [
  "Vehicle", "State", "Fleet", "Transporter", "Device", "Last online", "Days offline", "What to do", "Last alert", "Camera blocked (48 hours)",
  "Camera angle and lens", "Device faults (48 hours)", "Out of use reason", "Expected back", "Last reading",
];
const HEALTH_WIDTHS = [16, 18, 20, 26, 18, 18, 14, 32, 18, 26, 44, 44, 30, 16, 18];

function healthRow(v: TowerVehicleRow): Cell[] {
  const t = v.tower;
  const offline = v.state === "OFFLINE";
  return [
    v.plate,
    HEALTH_STATE_LABEL[v.state],
    v.fleet,
    v.transporter,
    t?.deviceId ?? "",
    time(t?.lastSeenAt) || (offline ? "Never online" : ""),
    offline && t?.lastSeenAt && t.checkedAt ? Math.floor((t.checkedAt.getTime() - t.lastSeenAt.getTime()) / 86_400_000) : null,
    offline ? OFFLINE_AGES.find((a) => a.key === offlineAge(t))!.todo : "",
    time(t?.lastAlertAt),
    v.blocked,
    v.cameras.map((c) => `${VIEW_LABEL[c.view] ?? "Camera"}: ${CAMERA_STATE_LABEL[c.state as CameraState]}${c.reason ? ` (${c.reason})` : ""}`).join("; "),
    v.faults.map((f) => `${f.label} (${f.count})`).join(", "),
    v.state === "OUT" ? (t?.outReason ?? "") : "",
    v.state === "OUT" ? (t?.outUntil?.toISOString().slice(0, 10) ?? "") : "",
    time(t?.checkedAt),
  ];
}

/** One client: every vehicle and one sheet per problem. Several: every vehicle of each client, on its own sheet. */
export function healthSheets(clients: ClientRows<TowerVehicleRow>[]): SheetSpec[] {
  const name = sheetNamer();
  name("Summary");
  const list = (title: string, rows: TowerVehicleRow[]): SheetSpec => ({
    name: name(title),
    headers: HEALTH_HEADERS,
    widths: HEALTH_WIDTHS,
    textColumns: [1, 5],
    rows: rows.map(healthRow),
  });
  const count = (tab: HealthTab) => (rows: TowerVehicleRow[]) => rows.filter((v) => inHealthTab(v, tab)).length;
  const problems = HEALTH_TABS.filter((t) => t.key !== "working" && t.key !== "online");
  return [
    summary(clients, [
      ["Last reading", (rows) => time(newest(rows.map((v) => v.tower?.checkedAt))) || "Not read yet"],
      ["Vehicles", (rows) => rows.length],
      [
        "Online (%)",
        (rows) => {
          const on = count("online")(rows);
          const known = on + count("offline")(rows);
          return known ? Math.round((on / known) * 100) : null;
        },
      ],
      ...HEALTH_TABS.map((t): [string, (rows: TowerVehicleRow[]) => Cell] => [t.label, count(t.key)]),
      ...OFFLINE_AGES.map((a): [string, (rows: TowerVehicleRow[]) => Cell] => [
        a.key === "never" ? "Offline, never online" : `Offline ${a.label.toLowerCase()}`,
        (rows) => rows.filter((v) => v.state === "OFFLINE" && offlineAge(v.tower) === a.key).length,
      ]),
    ]),
    ...(clients.length === 1
      ? [list("All vehicles", clients[0].rows), ...problems.map((t) => list(t.label, clients[0].rows.filter((v) => inHealthTab(v, t.key))))]
      : clients.map((c) => list(c.name, c.rows))),
  ];
}

const CHANGE_LABEL: Record<Change, string> = { SAME: "Same driver as before", CHANGED: "Another driver", UNSURE: "Not clear who drives" };
/** Most drives on one sheet: the newest stay. */
const MAX_DRIVES = 20_000;

/** Every Primary vehicle with its driving, and every single drive. No pictures: those stay in the app. */
export function shiftSheets(clients: ClientRows<ShiftRow>[], period: string): SheetSpec[] {
  const name = sheetNamer();
  name("Summary");
  const one = clients.length === 1;
  const drives = (rows: ShiftRow[]) => rows.reduce((n, v) => n + v.drives.length, 0);
  return [
    summary(clients, [
      ["Period", () => period],
      ["Driving read up to", (rows) => time(newest(rows.map((v) => v.tower?.shiftReadTo))) || "Not read yet"],
      ["Primary vehicles", (rows) => rows.length],
      ...SHIFT_STATES.map((s): [string, (rows: ShiftRow[]) => Cell] => [SHIFT_LABEL[s], (rows) => rows.filter((v) => v.shift.state === s).length]),
      ["Driving now", (rows) => rows.filter((v) => v.shift.driving).length],
      ["Only one driver seen", (rows) => rows.filter((v) => v.shift.seen === "ONE").length],
      ["Drives", drives],
      ...(clients.some((c) => drives(c.rows) > MAX_DRIVES)
        ? [["Drives in this file (the newest)", (rows) => Math.min(drives(rows), MAX_DRIVES)] as [string, (rows: ShiftRow[]) => Cell]]
        : []),
    ]),
    ...clients.flatMap((c): SheetSpec[] => [
      {
        name: name(one ? "Vehicles" : `${c.name.slice(0, 20)} vehicles`),
        headers: ["Vehicle", "Status", "Fleet", "Transporter", "Driving (hours)", "Longest, same driver for sure (hours)", "Longest without a seen change (hours)", "Drivers", "Driving now", "Drives"],
        widths: [16, 24, 20, 26, 16, 36, 38, 24, 14, 10],
        textColumns: [1],
        rows: c.rows.map((v) => {
          const drove = v.shift.state !== "NONE";
          return [
            v.plate, SHIFT_LABEL[v.shift.state], v.fleet, v.transporter, inHours(v.shift.total), drove ? inHours(v.shift.sure) : null, drove ? inHours(v.shift.most) : null,
            drove ? SEEN_LABEL[v.shift.seen] : "", v.shift.driving ? "Yes" : "No", v.drives.length,
          ];
        }),
      },
      {
        name: name(one ? "Drives" : `${c.name.slice(0, 20)} drives`),
        headers: ["Vehicle", "Transporter", "Started", "Ended", "Minutes", "Driver", "People in the cabin", "Without a change, at most (hours)", `Over ${LIMIT_MIN / 60} hours`, "Note", "Set by"],
        widths: [16, 26, 18, 18, 10, 30, 20, 34, 18, 44, 22],
        textColumns: [1],
        rows: c.rows
          .flatMap((v) => v.drives.map((d) => ({ v, d })))
          .sort((a, b) => b.d.startAt.getTime() - a.d.startAt.getTime())
          .slice(0, MAX_DRIVES)
          .map(({ v, d }) => [
            v.plate, v.transporter, time(d.startAt), time(d.endAt), d.minutes,
            CHANGES.includes(d.change as Change) ? CHANGE_LABEL[d.change as Change] : d.rested ? "First drive after a long rest" : d.checkedAt ? "Nothing before it to compare with" : "Not compared",
            d.people, inHours(d.most), d.sure > LIMIT_MIN ? "Yes" : d.most > LIMIT_MIN ? "Not confirmed" : "No", d.note, d.reviewedByName,
          ]),
      },
    ]),
  ];
}