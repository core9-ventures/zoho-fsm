import "server-only";
import { count, type BotTask } from "./bots.types";
import { daysSince, each, may, unknownButton, type BotContext, type BotDef } from "./bots.kit";
import { nextSlot, suggest, VISIT_MIN, type OpenJob, type Tech } from "./dispatch.rules";
import { dbFor, everyClient } from "@/lib/auth";
import { ConflictError } from "@/lib/errors";
import { formatIn, fromCompanyTime } from "@/lib/tz";
import { inScope } from "@/modules/ds/fleet/derive";
// eslint-disable-next-line no-restricted-imports -- not in the index: only the office screens load it.
import { lastPositions } from "@/modules/field/nearby.service";
import { vehicleKey } from "@/modules/nd/nd.source";
import { requestsService } from "@/modules/requests";
import { schedulingService } from "@/modules/scheduling";

const ACTIVE = ["SCHEDULED", "EN_ROUTE", "ON_SITE"] as const;
const LOCAL = "yyyy-MM-dd'T'HH:mm";
const DAY = 86_400_000;
const ALL_DAYS = ["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"];
/** A visit nobody started this long after it should have ended is late. */
const LATE_MS = 60 * 60_000;

export const zone = async (c: BotContext) => (await c.db.company.findFirst({ where: { id: c.user.companyId! }, select: { timeZone: true } }))?.timeZone ?? "Asia/Karachi";
/** The company's wall clock as if it were UTC (what dispatch.rules works with). */
export const wall = (d: Date, tz: string) => Date.parse(`${formatIn(d, tz, LOCAL)}:00Z`);
export const local = (ms: number) => new Date(ms).toISOString().slice(0, 16);
export const say = (ms: number) => formatIn(new Date(ms), "UTC", "EEE d MMM, HH:mm");

const jobSelect = {
  id: true,
  number: true,
  title: true,
  customerId: true,
  customer: { select: { name: true, shortName: true } },
  address: { select: { latitude: true, longitude: true } },
} as const;

export async function technicians(c: BotContext, tz: string): Promise<Tech[]> {
  const [people, booked, spots] = await Promise.all([
    c.db.user.findMany({
      where: { role: "TECHNICIAN", isActive: true },
      orderBy: { fullName: "asc" },
      select: { id: true, fullName: true, transporters: true, technicianProfile: { select: { workStart: true, workEnd: true, workingDays: true } } },
    }),
    // A technician who is at another client then is busy too.
    dbFor(everyClient(c.user)).appointment.findMany({
      where: { status: { in: [...ACTIVE] }, scheduledEnd: { gt: new Date() } },
      select: { technicianId: true, scheduledStart: true, scheduledEnd: true },
    }),
    c.db.technicianLocation.findMany({
      where: { recordedAt: { gte: new Date(Date.now() - DAY) } },
      orderBy: [{ technicianId: "asc" }, { recordedAt: "desc" }],
      distinct: ["technicianId"],
      select: { technicianId: true, latitude: true, longitude: true },
    }),
  ]);
  const at = new Map(spots.map((s) => [s.technicianId, { lat: Number(s.latitude), lng: Number(s.longitude) }]));
  return people.map((p) => ({
    id: p.id,
    name: p.fullName,
    transporters: p.transporters,
    workStart: p.technicianProfile?.workStart ?? "09:00",
    workEnd: p.technicianProfile?.workEnd ?? "18:00",
    workingDays: p.technicianProfile?.workingDays ?? ALL_DAYS,
    at: at.get(p.id) ?? null,
    busy: booked.filter((b) => b.technicianId === p.id).map((b) => ({ start: wall(b.scheduledStart, tz), end: wall(b.scheduledEnd, tz) })),
  }));
}

/** Where each job is: its site, or the last position of the vehicle its title names. */
async function places(c: BotContext, jobs: { id: string; title: string; customerId: string; address: { latitude: unknown; longitude: unknown } | null }[]): Promise<OpenJob[]> {
  if (!jobs.length) return [];
  const [cars, where] = await Promise.all([
    c.db.vehicle.findMany({ where: { customerId: { in: [...new Set(jobs.map((j) => j.customerId))] } }, select: { id: true, plate: true, transporter: true, customerId: true } }),
    lastPositions(c.db, c.user.companyId!),
  ]);
  const keyed = cars.map((v) => ({ ...v, key: vehicleKey(v.plate) })).filter((v) => v.key.length > 3);
  return jobs.map((j) => {
    const title = vehicleKey(j.title);
    const car = keyed.find((v) => v.customerId === j.customerId && title.includes(v.key));
    const site = j.address?.latitude != null && j.address.longitude != null ? { lat: Number(j.address.latitude), lng: Number(j.address.longitude) } : null;
    return { id: j.id, transporter: car?.transporter ?? null, at: site ?? (car ? (where.get(car.id) ?? null) : null) };
  });
}

const canAssign = (c: BotContext) => may(c, "dispatch:edit");

/** Dispatch: a technician and an hour for every job that waits, and a new hour for a visit nobody started. */
export const dispatchBot: BotDef = {
  see: (c) => may(c, "dispatch:view"),
  async read(c) {
    const tz = await zone(c);
    const [jobs, late, techs] = await Promise.all([
      c.db.workOrder.findMany({
        where: { status: "NEW", appointments: { none: { status: { in: [...ACTIVE] } } } },
        orderBy: [{ priority: "asc" }, { dueDate: { sort: "asc", nulls: "last" } }, { createdAt: "asc" }],
        take: 200,
        select: jobSelect,
      }),
      c.db.appointment.findMany({
        where: { status: "SCHEDULED", scheduledEnd: { lt: new Date(Date.now() - LATE_MS) }, workOrder: { status: { in: ["SCHEDULED", "DISPATCHED"] }, deletedAt: null } },
        orderBy: { scheduledStart: "asc" },
        take: 100,
        select: { technicianId: true, scheduledStart: true, technician: { select: { fullName: true } }, workOrder: { select: jobSelect } },
      }),
      technicians(c, tz),
    ]);
    if (!techs.length) return { line: `${count(jobs.length, "job")} without a technician. Add technicians under Users first.`, tasks: [], waiting: true };
    const now = wall(new Date(), tz);
    const plan = suggest(await places(c, jobs), techs, now, inScope);
    const byId = new Map(jobs.map((j) => [j.id, j]));
    const tasks: BotTask[] = [];
    if (plan.length)
      tasks.push({
        key: "assign",
        title: `Give ${count(plan.length, "job")} to a technician`,
        hint: "Who can be there first, inside working hours. The technician is told.",
        acts: canAssign(c) ? [{ key: "assign", one: "Give", all: "Approve all" }] : undefined,
        rows: plan.map((s) => {
          const j = byId.get(s.job)!;
          return {
            id: `${s.job}|${s.tech}|${local(s.start)}`,
            cells: [j.number, `${j.title}, ${j.customer.shortName ?? j.customer.name}`, `${s.name}, ${say(s.start)}`, s.km === null ? "Distance not known" : `${Math.round(s.km)} km away`],
            href: `/work-orders/${s.job}`,
          };
        }),
      });
    const again = late.flatMap((a) => {
      const t = techs.find((x) => x.id === a.technicianId);
      const start = t && nextSlot(t, now);
      if (!t || start == null) return [];
      // The next late visit of the same person gets the hour after this one.
      t.busy.push({ start, end: start + VISIT_MIN * 60_000 });
      return [{ a, t, start }];
    });
    if (again.length)
      tasks.push({
        key: "late",
        title: `Plan ${count(again.length, "missed visit")} again`,
        hint: "The visit should be over, and nobody started it. The same technician gets the next free hour.",
        acts: canAssign(c) ? [{ key: "assign", one: "Plan again", all: "Approve all" }] : undefined,
        rows: again.map(({ a, t, start }) => ({
          id: `${a.workOrder.id}|${t.id}|${local(start)}`,
          cells: [a.workOrder.number, `${a.workOrder.title}, ${a.workOrder.customer.shortName ?? a.workOrder.customer.name}`, `Was ${formatIn(a.scheduledStart, tz, "EEE d MMM, HH:mm")}`, `${t.name}, ${say(start)}`],
          href: `/work-orders/${a.workOrder.id}`,
        })),
      });
    const left = jobs.length - plan.length;
    return { line: `${count(techs.length, "technician")}, ${count(jobs.length, "job")} without one.${left ? ` For ${left} nobody is free in the next two weeks.` : ""}`, tasks };
  },
  async run(c, task, act, ids) {
    if ((task !== "assign" && task !== "late") || act !== "assign" || !canAssign(c)) throw unknownButton();
    const tz = await zone(c);
    const jobs = new Map(
      (await c.db.workOrder.findMany({ where: { id: { in: ids.map((i) => i.split("|")[0]) } }, select: { id: true, number: true, title: true } })).map((j) => [j.id, j]),
    );
    return each(
      ids.map((i) => i.split("|")),
      ([id]) => jobs.get(id)?.number ?? "Job",
      (n) => `${count(n, "job")} given to a technician`,
      async ([id, technicianId, start]) => {
        const at = fromCompanyTime(start, tz);
        if (at.getTime() < Date.now() - 5 * 60_000) throw new ConflictError("The suggested hour has passed. Refresh the page.");
        await schedulingService.schedule(c.db, c.user, id, { technicianId, start, durationMin: VISIT_MIN });
        await c.db.notification.createMany({
          data: [{ companyId: c.user.companyId!, userId: technicianId, title: `New job: ${jobs.get(id)!.title}`, body: `${jobs.get(id)!.number}, ${formatIn(at, tz, "EEE d MMM, HH:mm")}`, link: `/my-jobs/${id}` }],
        });
      },
    );
  },
};

/** Service requests: every new one becomes a work order, unless the same work is already open. */
export const requestsBot: BotDef = {
  see: (c) => may(c, "requests:view"),
  async read(c) {
    const [waiting, open] = await Promise.all([
      c.db.serviceRequest.findMany({
        where: { status: "NEW" },
        orderBy: [{ priority: "asc" }, { createdAt: "asc" }],
        take: 200,
        select: { id: true, number: true, title: true, priority: true, customerId: true, assetId: true, createdAt: true, customer: { select: { name: true, shortName: true } } },
      }),
      c.db.workOrder.findMany({
        where: { status: { notIn: ["COMPLETED", "CLOSED", "CANCELLED"] } },
        select: { number: true, title: true, customerId: true, assetId: true },
      }),
    ]);
    const words = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
    const rows = waiting.map((r) => ({
      r,
      same: open.find((w) => w.customerId === r.customerId && (words(w.title) === words(r.title) || (!!r.assetId && w.assetId === r.assetId))),
    }));
    const age = (d: Date) => (daysSince(d) ? `${count(daysSince(d), "day")} ago` : "Today");
    const cells = (r: (typeof waiting)[number]) => [r.number, `${r.title}, ${r.customer.shortName ?? r.customer.name}`, age(r.createdAt)];
    const fresh = rows.filter((x) => !x.same);
    const double = rows.filter((x) => x.same);
    const tasks: BotTask[] = [];
    if (fresh.length)
      tasks.push({
        key: "new",
        title: `Turn ${count(fresh.length, "request")} into work orders`,
        hint: "The Dispatch bot then suggests a technician.",
        acts: may(c, "workOrders:create") ? [{ key: "convert", one: "Make work order", all: "Approve all" }] : undefined,
        rows: fresh.map(({ r }) => ({ id: r.id, cells: cells(r) })),
      });
    if (double.length)
      tasks.push({
        key: "double",
        title: `${count(double.length, "request")} may already have a job`,
        hint: "The same customer has an open work order for the same work.",
        acts: [...(may(c, "requests:edit") ? [{ key: "cancel", one: "Cancel request" }] : []), ...(may(c, "workOrders:create") ? [{ key: "convert", one: "Make work order" }] : [])],
        rows: double.map(({ r, same }) => ({ id: r.id, cells: [...cells(r), `Open: ${same!.number}`] })),
      });
    return { line: `${count(waiting.length, "new request")}.`, tasks };
  },
  async run(c, task, act, ids) {
    if (!["new", "double"].includes(task)) throw unknownButton();
    const rows = await c.db.serviceRequest.findMany({ where: { id: { in: ids } }, select: { id: true, number: true } });
    if (act === "cancel" && task === "double" && may(c, "requests:edit"))
      return each(rows, (r) => r.number, (n) => `${count(n, "request")} cancelled`, (r) => requestsService.cancel(c.db, c.user, r.id));
    if (act !== "convert" || !may(c, "workOrders:create")) throw unknownButton();
    return each(
      rows,
      (r) => r.number,
      (n) => `${count(n, "work order")} made`,
      (r) => requestsService.convert(c.db, c.user, r.id, { checklistTemplateId: "", dueDate: "" }),
    );
  },
};
