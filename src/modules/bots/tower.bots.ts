import "server-only";
import { count, type BotRow, type BotTask } from "./bots.types";
import { daysSince, each, makeJob, may, unknownButton, type BotContext, type BotDef } from "./bots.kit";
import { mapLink } from "@/lib/geo";
import { formatIn } from "@/lib/tz";
// eslint-disable-next-line no-restricted-imports -- not in the index: only the office screens load it.
import { lastPositions, plannedWork } from "@/modules/field/nearby.service";
import { DRIVER_DAY, NOISY_DAY, offlineAge, SCORE_DAYS, TOWER_HOURS, towerScope, towerService, type TowerVehicleRow } from "@/modules/tower";

const TZ = "Asia/Karachi";
const lastSeen = (v: TowerVehicleRow) => (v.tower?.lastSeenAt ? `Last online ${formatIn(v.tower.lastSeenAt, TZ, "d MMM yyyy")}` : "Never online");
const byAge = (a: TowerVehicleRow, b: TowerVehicleRow) => (a.tower?.lastSeenAt?.getTime() ?? 0) - (b.tower?.lastSeenAt?.getTime() ?? 0);
const plates = (list: TowerVehicleRow[]) => list.map((v) => v.plate).join(", ");

/** The jobs the bot can make for a vehicle: what it is called, and what the technician reads. */
const JOBS: Record<string, { what: string; todo: (v: TowerVehicleRow) => string; priority: "HIGH" | "MEDIUM" }> = {
  redo: { what: "Redo", todo: () => "Offline for more than 10 days. Check the power, SIM and wiring, and bring the device back online.", priority: "HIGH" },
  long: { what: "Check device", todo: () => "Offline for more than 30 days. Repair the device, or report that it should come out.", priority: "HIGH" },
  never: { what: "Check installation", todo: () => "The device was never online. Check that it is installed and connected.", priority: "MEDIUM" },
  fault: { what: "Repair", todo: (v) => v.faults.map((f) => `${f.label}: ${f.todo.toLowerCase()}`).join(". "), priority: "HIGH" },
  silent: { what: "Test device", todo: () => "Online, but it sends no alerts. Test the cameras and the alerts.", priority: "MEDIUM" },
  noisy: { what: "Check camera setting", todo: () => `More than ${NOISY_DAY} serious alerts a day: the camera angle or setting is the likelier cause than the driving.`, priority: "MEDIUM" },
};

async function jobsFor(c: BotContext, task: string, ids: string[]) {
  const job = JOBS[task];
  if (!job || !c.ds) throw unknownButton();
  const chosen = new Set(ids);
  const [rows, where] = await Promise.all([towerService.health(c.db, c.user, towerScope(c.ds)), lastPositions(c.db, c.user.companyId!)]);
  return each(
    rows.filter((v) => chosen.has(v.id)),
    (v) => v.plate,
    (n) => `${count(n, "job")} made, waiting on the Dispatch board`,
    (v) => {
      const p = where.get(v.id);
      return makeJob(c, {
        customerId: v.customerId,
        plate: v.plate,
        what: job.what,
        priority: job.priority,
        lines: [job.todo(v), lastSeen(v), v.transporter && `Transporter: ${v.transporter}`, p && `Last seen ${formatIn(p.at, TZ)}: ${mapLink(p.lat, p.lng)}`],
      });
    },
  );
}

const canMakeJobs = (c: BotContext) => may(c, "workOrders:create");
const JOB_ACTS = [{ key: "job", one: "Make job", all: "Approve all" }];

/** Vehicle health: a job for every vehicle that needs a technician, and a message for the transporters of the others. */
export const healthBot: BotDef = {
  see: (c) => may(c, "tower:view") && !!c.ds,
  async read(c) {
    const ds = c.ds!;
    const all = (await towerService.health(c.db, c.user, towerScope(ds))).filter((v) => v.state !== "OUT");
    const newest = all.reduce((t, v) => Math.max(t, v.tower?.checkedAt?.getTime() ?? 0), 0);
    if (!newest) return { line: "No vehicle has been read yet.", tasks: [], waiting: true };
    if (Date.now() - newest > TOWER_HOURS * 3_600_000)
      return { line: `The last reading is from ${formatIn(new Date(newest), TZ)}. The bot waits for a new one before it sends anybody out.`, tasks: [], waiting: true };
    const planned = await plannedWork(c.db, c.user, [ds.client.id]);
    const free = all.filter((v) => !planned(v.customerId, v.plate));
    const offline = free.filter((v) => v.state === "OFFLINE").sort(byAge);
    const aged = (age: string) => offline.filter((v) => offlineAge(v.tower) === age);
    const online = free.filter((v) => v.state === "WORKING" || v.state === "SILENT");
    const faulty = online.filter((v) => v.faults.length);
    const job = (key: string, list: TowerVehicleRow[], title: string, hint: string, why: (v: TowerVehicleRow) => string): BotTask[] =>
      list.length
        ? [{ key, title, hint, acts: canMakeJobs(c) ? JOB_ACTS : undefined, rows: list.map((v) => ({ id: v.id, cells: [v.plate, v.transporter ?? "No transporter", why(v)] })) }]
        : [];

    // One message per transporter, not one per vehicle.
    const ask = new Map<string, { away: TowerVehicleRow[]; blocked: TowerVehicleRow[] }>();
    const group = (v: TowerVehicleRow) => {
      const key = v.transporter?.trim() || "No transporter";
      return ask.get(key) ?? ask.set(key, { away: [], blocked: [] }).get(key)!;
    };
    for (const v of aged("short")) group(v).away.push(v);
    for (const v of online) if (v.blocked) group(v).blocked.push(v);
    const messages = [...ask].sort(([, a], [, b]) => b.away.length + b.blocked.length - a.away.length - a.blocked.length);
    const toAsk = messages.reduce((n, [, g]) => n + new Set([...g.away, ...g.blocked].map((v) => v.id)).size, 0);

    const redo = aged("redo");
    const long = aged("long");
    const never = aged("never");
    const silent = online.filter((v) => v.state === "SILENT" && !v.faults.length);
    const tasks: BotTask[] = [
      ...job("redo", redo, `Send a technician to ${count(redo.length, "vehicle")}`, "Offline for 10 to 30 days, and nobody is planned yet.", lastSeen),
      ...job("fault", faulty, `Repair ${count(faulty.length, "vehicle")} with a device fault`, "Online, but the device reports a fault.", (v) => v.faults.map((f) => f.todo).join(", ")),
      ...job("long", long, `Check ${count(long.length, "vehicle")} offline for over 30 days`, "Repair the device, or take it out if the vehicle no longer runs.", lastSeen),
      ...job("never", never, `Check the installation of ${count(never.length, "vehicle")}`, "The device was never online.", () => "Never online"),
      ...job("silent", silent, `Test ${count(silent.length, "device")}`, "Online, but no alerts for more than 48 hours.", (v) =>
        v.tower?.lastAlertAt ? `Last alert ${formatIn(v.tower.lastAlertAt, TZ, "d MMM yyyy")}` : "No alert yet",
      ),
    ];
    if (messages.length)
      tasks.push({
        key: "ask",
        title: `Ask ${count(messages.length, "transporter")} about ${count(toAsk, "vehicle")}`,
        hint: "Offline for 2 to 10 days, or the camera is blocked. The message is ready: copy it and send it yourself.",
        rows: messages.map(([name, g]): BotRow => {
          const parts = [g.away.length && `${g.away.length} offline`, g.blocked.length && `${g.blocked.length} camera blocked`].filter(Boolean);
          const text = [
            "Hello,",
            g.away.length && `These vehicles have been offline for more than 2 days: ${plates(g.away)}. Please tell us if they are parked or in a workshop.`,
            g.blocked.length && `The camera is blocked on: ${plates(g.blocked)}. Please ask the driver to clear it.`,
            "Thank you, Core9",
          ];
          return { id: name, cells: [name, parts.join(", ")], copy: text.filter(Boolean).join("\n\n") };
        }),
      });
    const sent = all.length - free.length;
    const up = all.filter((v) => v.state === "WORKING" || v.state === "SILENT").length;
    return { line: `${up.toLocaleString("en-US")} of ${count(all.length, "vehicle")} online. ${sent ? `${count(sent, "vehicle")} already ${sent === 1 ? "has" : "have"} a job.` : "No open jobs."}`, tasks };
  },
  run: (c, task, act, ids) => {
    if (act !== "job" || !canMakeJobs(c)) throw unknownButton();
    return jobsFor(c, task, ids);
  },
};

/** Safety alerts: follow-ups for risky driving, a camera check where the alerts cannot be true. */
export const safetyBot: BotDef = {
  see: (c) => may(c, "tower:view") && !!c.ds,
  async read(c) {
    const ds = c.ds!;
    const view = towerScope(ds);
    const [all, points, cases, planned] = await Promise.all([
      towerService.health(c.db, c.user, view),
      towerService.points(c.db),
      towerService.cases(c.db, c.user, view),
      plannedWork(c.db, c.user, [ds.client.id]),
    ]);
    const open = cases.filter((x) => !x.closedAt);
    const followed = new Set(open.map((x) => x.vehicleId));
    const scored = all.flatMap((v) => (points.has(v.id) ? [{ ...v, ...points.get(v.id)! }] : []));
    const noisy = scored.filter((v) => v.high > NOISY_DAY * SCORE_DAYS && !planned(v.customerId, v.plate)).sort((a, b) => b.high - a.high);
    // Where the camera itself is in doubt, the driver is not blamed.
    const risky = scored
      .filter((v) => v.driver > DRIVER_DAY * SCORE_DAYS && v.high <= NOISY_DAY * SCORE_DAYS && !followed.has(v.id))
      .sort((a, b) => b.driver - a.driver);
    const old = open.filter((x) => daysSince(x.updatedAt) >= 7);
    const edit = may(c, "tower:edit");
    const words = (plate: string, n: number) =>
      `Hello,\n\nVehicle ${plate} had ${n.toLocaleString("en-US")} drowsy driving or phone use alerts in the last ${SCORE_DAYS} days. Please talk to the driver and tell us what you agreed.\n\nThank you, Core9`;
    const tasks: BotTask[] = [];
    if (risky.length)
      tasks.push({
        key: "risk",
        title: `Follow up ${count(risky.length, "vehicle")} with risky driving`,
        hint: `More than ${DRIVER_DAY} drowsy or phone alerts a day. Open the follow-up, then copy the message and send it yourself.`,
        acts: edit ? [{ key: "case", one: "Open follow-up", all: "Approve all" }] : undefined,
        rows: risky.map((v) => ({ id: v.id, cells: [v.plate, v.transporter ?? "No transporter", `${v.driver.toLocaleString("en-US")} alerts in ${SCORE_DAYS} days`], copy: words(v.plate, v.driver) })),
      });
    if (noisy.length)
      tasks.push({
        key: "noisy",
        title: `Check the camera of ${count(noisy.length, "vehicle")}`,
        hint: `More than ${NOISY_DAY} serious alerts a day, more than driving explains.`,
        acts: canMakeJobs(c) ? JOB_ACTS : undefined,
        rows: noisy.map((v) => ({ id: v.id, cells: [v.plate, v.transporter ?? "No transporter", `${v.high.toLocaleString("en-US")} serious alerts in ${SCORE_DAYS} days`] })),
      });
    if (old.length)
      tasks.push({
        key: "old",
        title: `${count(old.length, "follow-up")} without news for a week`,
        hint: "Ask the transporter again, or close it.",
        rows: old.map((x) => ({ id: x.id, cells: [x.vehicle.plate, x.vehicle.transporter ?? "No transporter", `Last change ${formatIn(x.updatedAt, TZ, "d MMM")}`] })),
        link: { label: "Open follow-ups", href: "/tower/safety?tab=cases" },
      });
    return { line: `${count(scored.length, "vehicle")} with driving alerts in the last ${SCORE_DAYS} days, ${count(open.length, "open follow-up")}.`, tasks };
  },
  async run(c, task, act, ids) {
    if (task === "noisy" && act === "job" && canMakeJobs(c)) return jobsFor(c, "noisy", ids);
    if (task !== "risk" || act !== "case" || !may(c, "tower:edit")) throw unknownButton();
    const rows = await c.db.vehicle.findMany({ where: { id: { in: ids } }, select: { id: true, plate: true } });
    return each(
      rows,
      (v) => v.plate,
      (n) => `${count(n, "follow-up")} opened`,
      (v) => towerService.openCase(c.db, c.user, { vehicleId: v.id, note: `Safety bot: more than ${DRIVER_DAY} drowsy or phone alerts a day` }),
    );
  },
};
