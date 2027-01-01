import "server-only";
import { BOT_ROWS, count, type BotTask } from "./bots.types";
import { daysSince, each, makeJob, may, unknownButton, type BotContext, type BotDef } from "./bots.kit";
import { installationProblems } from "./installation.rules";
import { dbFor as dsDbFor } from "@/lib/ds/auth";
import { isCore9Email } from "@/lib/ds/client-access";
import { env } from "@/lib/ds/env";
import { canWriteRecords } from "@/lib/ds/permissions";
import { isTopAdmin } from "@/lib/roles";
import { formatIn, todayIn } from "@/lib/tz";
import { loadFleet, type DerivedVehicle, type Fleet } from "@/modules/ds/fleet";
import { inScope } from "@/modules/ds/fleet/derive";
import { recordsService } from "@/modules/ds/records";
import { assignedTo } from "@/modules/ds/records/records.assigned";
import { vehiclesService } from "@/modules/ds/vehicles";
// eslint-disable-next-line no-restricted-imports -- not in the index: only the office screens load it.
import { plannedWork, planVisit } from "@/modules/field/nearby.service";
import { installationsService, KIND_LABEL, kindOf } from "@/modules/installations";
import { vehicleKey } from "@/modules/nd/nd.source";
import { towerScope, towerService } from "@/modules/tower";
import { logPlannedVisit } from "@/modules/visits";

const DAY = 86_400_000;
const TZ = "Asia/Karachi";
const list = (words: string[]) => {
  const s = words.join(", ");
  return s.charAt(0).toUpperCase() + s.slice(1);
};

// ---------------------------------------------------------------------------
// Installations
// ---------------------------------------------------------------------------
const HELD_DAYS = 3;
const LOOK_BACK = 30;

async function installations(c: BotContext) {
  const rows = await c.db.installation.findMany({
    where: { OR: [{ status: { in: ["IN_APPROVAL", "ON_HOLD"] } }, { status: "COMPLETED", createdAt: { gte: new Date(Date.now() - LOOK_BACK * DAY) } }] },
    orderBy: { createdAt: "asc" },
    include: { customer: { select: { name: true, shortName: true } } },
  });
  const files = await c.db.attachment.findMany({
    where: { entityType: "INSTALLATION", entityId: { in: rows.map((r) => r.id) } },
    select: { entityId: true, slot: true, kind: true },
  });
  const by = new Map<string, typeof files>();
  for (const f of files) by.set(f.entityId, [...(by.get(f.entityId) ?? []), f]);
  return rows.map((r) => ({ ...r, problems: installationProblems(r, by.get(r.id) ?? []) }));
}
type Installation = Awaited<ReturnType<typeof installations>>[number];

/** Installations: reads the photos and details before a person approves, and sends back what is not complete. */
export const installationsBot: BotDef = {
  see: (c) => may(c, "installations:view"),
  async read(c) {
    const rows = await installations(c);
    const people = new Map((await c.db.user.findMany({ where: { id: { in: rows.flatMap((r) => r.createdById ?? []) } }, select: { id: true, fullName: true } })).map((u) => [u.id, u.fullName]));
    const edit = may(c, "installations:edit");
    // Records the office held are approved and sent back by admins only.
    const approve = edit && isTopAdmin(c.user);
    const only = approve ? "" : " Only an admin can do this.";
    const cells = (r: Installation, last: string) => [r.vehicleNo, `${KIND_LABEL[kindOf(r.kind)]}, ${r.customer?.shortName ?? r.customer?.name ?? "no customer"}`, people.get(r.createdById ?? "") ?? "Technician not known", last];
    const row = (r: Installation, last: string) => ({ id: r.id, cells: cells(r, last), href: `/installations/${r.id}` });
    const wait = rows.filter((r) => r.status === "IN_APPROVAL");
    const ready = wait.filter((r) => !r.problems.length);
    const wrong = wait.filter((r) => r.problems.length);
    const held = rows.filter((r) => r.status === "ON_HOLD" && daysSince(r.holdAt ?? r.updatedAt) >= HELD_DAYS);
    const poor = rows.filter((r) => r.status === "COMPLETED" && r.problems.length);
    const tasks: BotTask[] = [];
    if (ready.length)
      tasks.push({
        key: "ready",
        title: `Approve ${count(ready.length, "record")}`,
        hint: `Photos, city, place and the client's approval are all there.${only}`,
        acts: approve ? [{ key: "approve", one: "Approve", all: "Approve all" }] : undefined,
        rows: ready.map((r) => row(r, "Complete")),
      });
    if (wrong.length)
      tasks.push({
        key: "wrong",
        title: `Send ${count(wrong.length, "record")} back to the technician`,
        hint: `Something is still missing. The technician sees the reason.${only}`,
        acts: approve ? [{ key: "back", one: "Send back", all: "Approve all" }] : undefined,
        rows: wrong.map((r) => row(r, list(r.problems))),
      });
    if (held.length)
      tasks.push({
        key: "held",
        title: `${count(held.length, "record")} on hold for more than ${HELD_DAYS} days`,
        hint: "The technician gets a reminder in the app.",
        acts: edit ? [{ key: "remind", one: "Remind", all: "Remind all" }] : undefined,
        rows: held.map((r) => row(r, r.holdReason ?? "No reason written")),
      });
    if (poor.length)
      tasks.push({
        key: "poor",
        title: `${count(poor.length, "finished record")} with something missing`,
        hint: `From the last ${LOOK_BACK} days. Send back the ones that matter: they go on hold.`,
        acts: edit ? [{ key: "back", one: "Send back" }] : undefined,
        rows: poor.map((r) => row(r, list(r.problems))),
      });
    return { line: `${count(wait.length, "record")} waiting for approval, ${rows.filter((r) => r.status === "ON_HOLD").length} on hold.`, tasks };
  },
  async run(c, task, act, ids) {
    if (!may(c, "installations:edit")) throw unknownButton();
    const chosen = new Set(ids);
    const rows = (await installations(c)).filter((r) => chosen.has(r.id));
    const name = (r: Installation) => r.vehicleNo;
    if (task === "ready" && act === "approve")
      return each(rows, name, (n) => `${count(n, "record")} approved`, (r) => installationsService.completeByOffice(c.db, c.user, r.id));
    if ((task === "wrong" || task === "poor") && act === "back")
      return each(rows, name, (n) => `${count(n, "record")} sent back`, (r) => installationsService.putOnHold(c.db, c.user, r.id, list(r.problems).slice(0, 300)));
    if (task === "held" && act === "remind")
      return each(
        rows.filter((r) => r.createdById),
        name,
        (n) => `${count(n, "reminder")} sent`,
        (r) =>
          c.db.notification.createMany({
            data: [{ companyId: r.companyId, userId: r.createdById!, title: `Please finish ${r.vehicleNo}`, body: r.holdReason ?? "This record is on hold.", link: `/new-installation/${r.id}` }],
          }),
      );
    throw unknownButton();
  },
};

// ---------------------------------------------------------------------------
// Service visits
// ---------------------------------------------------------------------------
const DRAFT_DAYS = 2;

/** Core9's own technicians of the DriveSense service: they work from "My work". */
async function visitTechs(c: BotContext) {
  const people = await c.db.user.findMany({ where: { role: "STANDARD_USER", isActive: true }, orderBy: { fullName: "asc" }, select: { id: true, fullName: true, email: true, transporters: true } });
  return people.filter((p) => isCore9Email(p.email, env.CORE9_DOMAINS));
}

/** Who visited this transporter last, else the one with the fewest planned visits. */
function chooseTech(v: DerivedVehicle, fleet: Fleet, techs: Awaited<ReturnType<typeof visitTechs>>, load: Map<string, number>) {
  const allowed = techs.filter((t) => !t.transporters.length || inScope(v.transporter, t.transporters));
  const last = fleet.live
    .filter((r) => r.module === "Service" && r.status === "Submitted" && r.vid && fleet.vmap[r.vid]?.transporter === v.transporter)
    .sort((a, b) => (b.date ?? "").localeCompare(a.date ?? ""))[0]?.techName;
  const known = allowed.find((t) => t.fullName.toLowerCase() === last?.toLowerCase());
  // A technician with a full list is not given more only because they know the way.
  const least = [...allowed].sort((a, b) => (load.get(a.id) ?? 0) - (load.get(b.id) ?? 0))[0];
  return known && (load.get(known.id) ?? 0) <= (load.get(least.id) ?? 0) + 10 ? known : least;
}

async function serviceState(c: BotContext) {
  const ds = c.ds!;
  const db = dsDbFor(ds);
  const fleet = await loadFleet(ds);
  const [isPlanned, techs, open, done] = await Promise.all([
    plannedWork(c.db, c.user, [ds.client.id]),
    visitTechs(c),
    db.serviceRecord.findMany({
      where: { archived: false, submittedAt: null },
      select: { code: true, type: true, plate: true, vid: true, status: true, techName: true, createdById: true, updatedAt: true, extra: true },
      orderBy: { updatedAt: "asc" },
    }),
    // A service job closed this quarter whose visit nobody logged: planning it again would send someone twice.
    c.db.workOrder.findMany({
      where: { customerId: ds.client.id, status: { in: ["COMPLETED", "CLOSED"] }, title: { startsWith: "Service " }, completedAt: { gte: new Date(`${fleet.quarterStart}T00:00:00+05:00`) } },
      select: { id: true, number: true, title: true },
    }),
  ]);
  const due = fleet.fVehicles.filter((v) => v.dueQ && !v.servicedQ);
  const jobOf = (v: DerivedVehicle) => done.find((w) => vehicleKey(w.title).includes(vehicleKey(v.plate)));
  // A job made from a planned visit has its open record already: the Visits bot asks for that one.
  const notLogged = due.flatMap((v) => (jobOf(v) && !isPlanned(ds.client.id, v.plate) ? [{ v, job: jobOf(v)! }] : []));
  const toPlan = due
    .filter((v) => !jobOf(v) && !isPlanned(ds.client.id, v.plate))
    .sort((a, b) => Number(b.rag === "r") - Number(a.rag === "r") || (a.transporter ?? "").localeCompare(b.transporter ?? "") || a.plate.localeCompare(b.plate));
  const load = new Map<string, number>();
  for (const r of open) {
    const id = assignedTo(r.extra)?.id;
    if (id) load.set(id, (load.get(id) ?? 0) + 1);
  }
  const plan = toPlan.map((v) => {
    const tech = techs.length ? chooseTech(v, fleet, techs, load) : undefined;
    if (tech) load.set(tech.id, (load.get(tech.id) ?? 0) + 1);
    return { v, tech };
  });
  const mine = new Set(fleet.fVehicles.map((v) => v.id));
  const stuck = open.filter((r) => r.status !== "Scheduled" && r.vid && mine.has(r.vid) && daysSince(r.updatedAt) >= DRAFT_DAYS);
  const checked = await Promise.all(stuck.slice(0, BOT_ROWS * 2).map(async (r) => ({ r, missing: await recordsService.check(db, fleet, r.code) })));
  return { ds, db, fleet, due, plan, checked, notLogged, tracked: fleet.live.some((r) => r.module === "Service") };
}

/** Quarterly service: a visit for every vehicle that is due, and an end to visits left half done. */
export const serviceBot: BotDef = {
  see: (c) => !!c.ds?.core9 && canWriteRecords(c.ds) && may(c, "ds:view"),
  async read(c) {
    const s = await serviceState(c);
    const write = may(c, "ds:edit");
    const tasks: BotTask[] = [];
    // Without any visit on record every vehicle would look missed.
    if (s.tracked && s.plan.length) {
      const missed = s.plan.filter(({ v }) => v.rag === "r").length;
      const people = s.plan.some((p) => p.tech);
      tasks.push({
        key: "plan",
        title: `Plan ${count(s.plan.length, "service visit")}`,
        hint: `${missed ? `${missed} missed last quarter, they come first. ` : ""}${people ? "Each goes to the My work list of the technician shown." : "Each is logged under Plan visits, where the Visits bot suggests a technician."}`,
        acts: write ? [{ key: "plan", one: "Plan", all: "Approve all" }] : undefined,
        rows: s.plan.map(({ v, tech }) => ({
          id: `${v.id}|${tech?.id ?? ""}`,
          cells: [v.plate, v.transporter || "No transporter", v.rag === "r" ? "Missed last quarter" : "Due this quarter", tech?.fullName ?? "To assign"],
          href: `/ds/fleet/${encodeURIComponent(v.id)}`,
        })),
      });
    }
    if (s.notLogged.length)
      tasks.push({
        key: "log",
        title: `Log the visit of ${count(s.notLogged.length, "finished job")}`,
        hint: "The job is done, but no visit is recorded, so the service does not count yet.",
        rows: s.notLogged.map(({ v, job }) => ({ id: job.id, cells: [v.plate, job.number, v.transporter || "No transporter"], href: `/work-orders/${job.id}` })),
        link: { label: "Log a visit", href: "/ds/visit" },
      });
    const row = ({ r, missing }: (typeof s.checked)[number]) => ({
      id: r.code,
      cells: [r.plate ?? "", r.type, r.techName ?? "Technician not known", missing.length ? missing.join("; ") : `Open for ${count(daysSince(r.updatedAt), "day")}`],
      href: `/ds/records/${encodeURIComponent(r.code)}`,
    });
    const ready = s.checked.filter((x) => !x.missing.length);
    const poor = s.checked.filter((x) => x.missing.length);
    if (ready.length)
      tasks.push({
        key: "submit",
        title: `Submit ${count(ready.length, "finished visit")}`,
        hint: `Everything is filled in, but nobody pressed Submit for ${DRAFT_DAYS} days. Submitting locks the record.`,
        acts: write ? [{ key: "submit", one: "Submit", all: "Approve all" }] : undefined,
        rows: ready.map(row),
      });
    if (poor.length)
      tasks.push({
        key: "poor",
        title: `${count(poor.length, "visit")} left half done`,
        hint: "The technician gets a reminder with what is missing.",
        acts: write ? [{ key: "remind", one: "Remind", all: "Remind all" }] : undefined,
        rows: poor.map(row),
      });
    return {
      line: s.tracked ? `${s.due.length.toLocaleString("en-US")} of ${count(s.fleet.fVehicles.filter((v) => v.dueQ).length, "vehicle")} still to service this quarter.` : "No service visit is recorded yet, so the bot cannot tell what is due.",
      tasks,
      waiting: !s.tracked,
    };
  },
  async run(c, task, act, ids) {
    if (!may(c, "ds:edit")) throw unknownButton();
    const s = await serviceState(c);
    if (task === "plan" && act === "plan") {
      const techs = new Map((await visitTechs(c)).map((t) => [t.id, t]));
      return each(
        ids.map((i) => i.split("|")),
        ([vid]) => s.fleet.vmap[vid]?.plate ?? vid,
        (n) => `${count(n, "service visit")} planned`,
        ([vid, techId]) => {
          const v = s.fleet.vmap[vid];
          const note = v.rag === "r" ? "Service missed last quarter" : "Service due this quarter";
          const tech = techs.get(techId);
          if (tech) return planVisit(c.db, s.ds, s.fleet, { code: v.id, plate: v.plate }, "SERVICE", tech, note);
          return logPlannedVisit(s.ds, s.fleet, { vehicle: v.id, type: "Service", date: todayIn(s.ds.client.timeZone), note });
        },
      );
    }
    const chosen = new Set(ids);
    const rows = s.checked.filter((x) => chosen.has(x.r.code));
    if (task === "submit" && act === "submit")
      return each(rows, (x) => x.r.plate ?? x.r.code, (n) => `${count(n, "visit")} submitted`, (x) => recordsService.submit(s.db, s.ds, s.fleet, x.r.code));
    if (task === "poor" && act === "remind")
      return each(
        rows.filter((x) => assignedTo(x.r.extra)?.id ?? x.r.createdById),
        (x) => x.r.plate ?? x.r.code,
        (n) => `${count(n, "reminder")} sent`,
        (x) =>
          c.db.notification.createMany({
            data: [
              {
                companyId: s.ds.client.companyId,
                userId: (assignedTo(x.r.extra)?.id ?? x.r.createdById)!,
                title: `Please finish the visit of ${x.r.plate}`,
                body: x.missing.join("; ").slice(0, 500),
                link: `/ds/records/${encodeURIComponent(x.r.code)}`,
              },
            ],
          }),
      );
    throw unknownButton();
  },
};

// ---------------------------------------------------------------------------
// Fleet register
// ---------------------------------------------------------------------------
async function fleetState(c: BotContext) {
  const ds = c.ds!;
  const [fleet, isPlanned, health] = await Promise.all([loadFleet(ds), plannedWork(c.db, c.user, [ds.client.id]), towerService.health(c.db, c.user, towerScope(ds))]);
  const reserved = new Map(fleet.devices.filter((d) => d.stage === "Allocated" && d.vid).map((d) => [d.vid!, d.serial]));
  const waits = fleet.fVehicles.filter((v) => v.fleetStatus === "Pending Installation" && !isPlanned(ds.client.id, v.plate)).sort((a, b) => a.plate.localeCompare(b.plate));
  // DriveSense already has a device on it: the register is behind, and a technician would go for nothing.
  const seen = new Map(health.flatMap((h) => (h.tower?.found && h.tower.deviceId ? [[h.code, h.tower] as const] : [])));
  const install = waits.filter((v) => !seen.has(v.id));
  const fitted = waits.flatMap((v) => (seen.has(v.id) ? [{ v, tower: seen.get(v.id)! }] : []));
  const unknown = fleet.vehicles.filter((v) => v.fleetStatus === "Not in register" && v.recCount > 0);
  const wrong = health.filter((v) => v.state === "NOT_FOUND");
  const byPlate = new Map<string, DerivedVehicle[]>();
  for (const v of fleet.fVehicles) {
    const key = vehicleKey(v.plate);
    if (key) byPlate.set(key, [...(byPlate.get(key) ?? []), v]);
  }
  const double = [...byPlate.values()].filter((l) => l.length > 1);
  const gaps = fleet.fVehicles.filter((v) => !v.transporter?.trim() || !v.fleet?.trim());
  return { ds, fleet, reserved, install, fitted, unknown, wrong, double, gaps };
}

/** Vehicles: installs what waits, adds what was visited but is not in the register, and shows what is wrong in it. */
export const fleetBot: BotDef = {
  see: (c) => !!c.ds?.core9 && canWriteRecords(c.ds) && may(c, "ds:view"),
  async read(c) {
    const s = await fleetState(c);
    const page = (id: string) => `/ds/fleet/${encodeURIComponent(id)}`;
    const tasks: BotTask[] = [];
    if (s.install.length)
      tasks.push({
        key: "install",
        title: `Install a device on ${count(s.install.length, "vehicle")}`,
        hint: "In the register without a device, and no job is planned yet.",
        acts: may(c, "workOrders:create") ? [{ key: "job", one: "Make job", all: "Approve all" }] : undefined,
        rows: s.install.map((v) => ({ id: v.id, cells: [v.plate, v.transporter || "No transporter", s.reserved.has(v.id) ? `Device ${s.reserved.get(v.id)} reserved` : "No device reserved"], href: page(v.id) })),
      });
    if (s.fitted.length)
      tasks.push({
        key: "fitted",
        title: `Check the device of ${count(s.fitted.length, "vehicle")}`,
        hint: "DriveSense has a device on them, but the register does not. No installation is needed.",
        rows: s.fitted.map(({ v, tower }) => ({
          id: v.id,
          cells: [v.plate, `Device ${tower.deviceId}`, tower.lastSeenAt ? `Last online ${formatIn(tower.lastSeenAt, TZ, "d MMM yyyy")}` : "Never online"],
          href: page(v.id),
        })),
      });
    if (s.unknown.length)
      tasks.push({
        key: "unknown",
        title: `Add ${count(s.unknown.length, "visited vehicle")} to the register`,
        hint: "Technicians visited them, but they are not in the vehicle register.",
        acts: may(c, "ds:edit") ? [{ key: "add", one: "Add", all: "Approve all" }] : undefined,
        rows: s.unknown.map((v) => ({ id: v.id, cells: [v.plate, v.transporter || "No transporter", count(v.recCount, "visit")], href: page(v.id) })),
      });
    if (s.wrong.length)
      tasks.push({
        key: "wrong",
        title: `Check the number of ${count(s.wrong.length, "vehicle")}`,
        hint: "DriveSense does not know this number, so its health cannot be read.",
        rows: s.wrong.map((v) => ({ id: v.id, cells: [v.plate, v.transporter ?? "No transporter"], href: page(v.code) })),
      });
    if (s.double.length)
      tasks.push({
        key: "double",
        title: `${count(s.double.length, "number plate")} listed twice`,
        hint: "Keep one and delete the other, or correct the number.",
        rows: s.double.map((l) => ({ id: l[0].id, cells: [l.map((v) => v.plate).join(" and "), l.map((v) => v.transporter || "No transporter").join(" and ")], href: page(l[0].id) })),
      });
    if (s.gaps.length)
      tasks.push({
        key: "gaps",
        title: `Complete ${count(s.gaps.length, "vehicle")}`,
        hint: "The transporter or the fleet is empty, so reports leave them out.",
        rows: s.gaps.map((v) => ({ id: v.id, cells: [v.plate, [!v.transporter?.trim() && "no transporter", !v.fleet?.trim() && "no fleet"].filter(Boolean).join(", ")], href: page(v.id) })),
      });
    const active = s.fleet.fVehicles.filter((v) => v.fleetStatus === "Active").length;
    return { line: `${active.toLocaleString("en-US")} of ${count(s.fleet.fVehicles.length, "vehicle")} with a device.`, tasks };
  },
  async run(c, task, act, ids) {
    const s = await fleetState(c);
    const chosen = new Set(ids);
    if (task === "install" && act === "job" && may(c, "workOrders:create"))
      return each(
        s.install.filter((v) => chosen.has(v.id)),
        (v) => v.plate,
        (n) => `${count(n, "job")} made, waiting on the Dispatch board`,
        (v) =>
          makeJob(c, {
            customerId: s.ds.client.id,
            plate: v.plate,
            what: "Installation",
            priority: "MEDIUM",
            lines: ["New installation.", v.transporter && `Transporter: ${v.transporter}`, v.city && `City: ${v.city}`, s.reserved.has(v.id) && `Reserved device: ${s.reserved.get(v.id)}`],
          }),
      );
    if (task === "unknown" && act === "add" && may(c, "ds:edit"))
      return each(
        s.unknown.filter((v) => chosen.has(v.id)),
        (v) => v.plate,
        (n) => `${count(n, "vehicle")} added to the register`,
        (v) => vehiclesService.change(dsDbFor(s.ds), s.ds, v.id, { inRegister: true, status: null }, { action: "Added to the register", reason: `Fleet bot: visited, ${formatIn(new Date(), TZ, "d MMM yyyy")}` }),
      );
    throw unknownButton();
  },
};
