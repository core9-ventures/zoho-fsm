import "server-only";
import { count, type BotTask } from "./bots.types";
import { each, may, unknownButton, type BotContext, type BotDef } from "./bots.kit";
import { nextSlot, suggest, VISIT_MIN, type Tech } from "./dispatch.rules";
import { local, say, technicians, wall, zone } from "./work.bots";
import { loadFleet } from "@/modules/ds/fleet";
import { inScope } from "@/modules/ds/fleet/derive";
// eslint-disable-next-line no-restricted-imports -- not in the index: only the office screens load it.
import { lastPositions } from "@/modules/field/nearby.service";
import { canPlanVisits, kindOfVisit, visitsService, type PlannedVisit } from "@/modules/visits";

const HOUR = VISIT_MIN * 60_000;
const ALL_DAYS = ["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"];
/** Visits the bot suggests a technician for at one time. */
const MOST = 200;
const midnight = (day: string) => Date.parse(`${day}T00:00:00Z`);

/** Everybody a visit can go to, with their taken hours. A DriveSense technician has no booked hours: their list fills their day. */
async function people(c: BotContext, tz: string, visits: PlannedVisit[], now: number): Promise<Tech[]> {
  const [app, all] = await Promise.all([technicians(c, tz), visitsService.technicians(c.db)]);
  const own = all
    .filter((t) => !t.app)
    .map((t) => {
      const tech: Tech = { id: t.id, name: t.name, transporters: t.transporters, workStart: "09:00", workEnd: "18:00", workingDays: ALL_DAYS, at: null, busy: [] };
      for (const v of visits.filter((x) => x.technician?.id === t.id && x.state !== "DONE")) {
        const start = v.time && v.date ? Date.parse(`${v.date}T${v.time}:00Z`) : nextSlot(tech, Math.max(now, midnight(v.date || "1970-01-01")));
        if (start) tech.busy.push({ start, end: start + HOUR });
      }
      return tech;
    });
  return [...app, ...own];
}

/** Planned visits: a technician and an hour for each one that waits, a reminder for the late ones, and the records left to finish. */
export const visitsBot: BotDef = {
  see: (c) => canPlanVisits(c.user, c.ds),
  async read(c) {
    const ds = c.ds!;
    const tz = await zone(c);
    const fleet = await loadFleet(ds);
    const visits = await visitsService.list({ ...c, ds }, fleet);
    const now = wall(new Date(), tz);
    const [techs, spots] = await Promise.all([people(c, tz, visits, now), lastPositions(c.db, c.user.companyId!)]);
    const edit = may(c, "dispatch:edit");
    const waiting = visits.filter((v) => v.state === "WAITING");
    const place = new Map((await c.db.vehicle.findMany({ where: { customerId: ds.client.id, code: { in: waiting.map((v) => v.vid) } }, select: { id: true, code: true } })).map((v) => [v.code, spots.get(v.id)]));
    const what = (v: PlannedVisit) => [kindOfVisit(v.type).label, v.transporter].filter(Boolean).join(", ");
    const page = (v: PlannedVisit) => `/ds/fleet/${encodeURIComponent(v.vid)}`;

    // One by one, because each visit has a day of its own; every suggestion fills that technician's hour.
    const plan = waiting.slice(0, MOST).flatMap((v) => {
      const from = Math.max(now, v.date ? midnight(v.date) : now);
      const [s] = suggest([{ id: v.code, at: place.get(v.vid) ?? null, transporter: v.transporter }], techs, from, inScope);
      if (!s) return [];
      techs.find((t) => t.id === s.tech)!.busy.push({ start: s.start, end: s.start + HOUR });
      return [{ v, s }];
    });
    const late = visits.filter((v) => v.state === "GIVEN" && v.late && !v.job && v.technician);
    const done = visits.filter((v) => v.state === "DONE");
    const tasks: BotTask[] = [];
    if (plan.length)
      tasks.push({
        key: "assign",
        title: `Give ${count(plan.length, "visit")} to a technician`,
        hint: "Who can be there first, from the planned day on and inside working hours. The technician is told.",
        acts: edit ? [{ key: "assign", one: "Give", all: "Approve all" }] : undefined,
        rows: plan.map(({ v, s }) => ({
          id: `${v.code}|${s.tech}|${local(s.start)}`,
          cells: [v.plate, what(v), `${s.name}, ${say(s.start)}`, s.km === null ? "Distance not known" : `${Math.round(s.km)} km away`],
          href: page(v),
        })),
      });
    if (late.length)
      tasks.push({
        key: "late",
        title: `${count(late.length, "visit")} not started on the planned day`,
        hint: "The technician gets a reminder.",
        acts: edit ? [{ key: "remind", one: "Remind", all: "Remind all" }] : undefined,
        rows: late.map((v) => ({ id: v.code, cells: [v.plate, what(v), v.technician!.name], href: page(v) })),
      });
    if (done.length)
      tasks.push({
        key: "finish",
        title: `Finish the record of ${count(done.length, "visit")}`,
        hint: "The technician's job is done. The visit counts after its record is submitted.",
        rows: done.map((v) => ({ id: v.code, cells: [v.plate, what(v), v.job?.number ?? ""], href: `/ds/records/${encodeURIComponent(v.code)}/edit` })),
      });
    const nobody = waiting.length && !techs.length;
    return {
      line: `${count(waiting.length, "visit")} without a technician, ${visits.filter((v) => v.state === "GIVEN" || v.state === "WORKING").length} given out.${nobody ? " Add technicians under Users first." : ""}`,
      tasks,
      waiting: !!nobody,
    };
  },
  async run(c, task, act, ids) {
    if (!may(c, "dispatch:edit")) throw unknownButton();
    const ctx = { ...c, ds: c.ds! };
    const visits = new Map((await visitsService.list(ctx, await loadFleet(ctx.ds))).map((v) => [v.code, v]));
    const plate = (code: string) => visits.get(code)?.plate ?? "Visit";
    if (task === "assign" && act === "assign")
      return each(
        ids.map((i) => i.split("|")),
        ([code]) => plate(code),
        (n) => `${count(n, "visit")} given to a technician`,
        ([code, technicianId, start]) => visitsService.assign(ctx, { code, technicianId, date: start.slice(0, 10), time: start.slice(11, 16) }),
      );
    if (task === "late" && act === "remind")
      return each(
        ids.flatMap((i) => visits.get(i) ?? []),
        (v) => v.plate,
        (n) => `${count(n, "reminder")} sent`,
        (v) =>
          c.db.notification.createMany({
            data: [{ companyId: ctx.ds.client.companyId, userId: v.technician!.id, title: `Still to visit: ${v.plate}`, body: [kindOfVisit(v.type).label, v.note].filter(Boolean).join(", ").slice(0, 500), link: "/ds/field" }],
          }),
      );
    throw unknownButton();
  },
};
