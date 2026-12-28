import "server-only";
import type { Prisma } from "@prisma/client";
import { stateOf } from "./visits.rules";
import { kindOfVisit, type AssignVisitInput, type CancelVisitInput, type LogVisitInput, type PlannedVisit, type VisitTechnician } from "./visits.schema";
import type { CurrentUser } from "@/lib/auth";
import type { AppDb } from "@/lib/db";
import { dbFor as dsDbFor, type CurrentUser as DsUser } from "@/lib/ds/auth";
import { isCore9Email } from "@/lib/ds/client-access";
import { withAuditNote } from "@/lib/ds/db";
import { env } from "@/lib/ds/env";
import { canWriteRecords } from "@/lib/ds/permissions";
import { BadRequestError, ConflictError, ForbiddenError, NotFoundError } from "@/lib/errors";
import { hasPermission, type AppPermission } from "@/lib/permissions";
import { fromCompanyTime, todayIn } from "@/lib/tz";
import { loadFleet, type Fleet } from "@/modules/ds/fleet";
import { inScope } from "@/modules/ds/fleet/derive";
import { recordsService } from "@/modules/ds/records";
import { assignedTo } from "@/modules/ds/records/records.assigned";
import { schedulingService } from "@/modules/scheduling";
import { workOrdersService } from "@/modules/work-orders";

const VISIT_MIN = 60;

/** Who asks, and the client picked at the top. */
export type VisitContext = { db: AppDb; user: CurrentUser; ds: DsUser };
type Job = { id: string; number: string };

const jobOf = (extra: unknown) => ((extra ?? {}) as { job?: Job }).job ?? null;
const allowed = (user: CurrentUser, permission: AppPermission) =>
  !!user.companyId && ["ADMIN", "DISPATCHER"].includes(user.role) && (!user.customRoleId || hasPermission(user.permissions, permission));

/** The office logs visits; giving them to a technician needs the right to edit the dispatch. */
export const canPlanVisits = (user: CurrentUser, ds: DsUser | null): ds is DsUser => !!ds?.core9 && canWriteRecords(ds) && allowed(user, "dispatch:view");
export const canAssignVisits = (user: CurrentUser, ds: DsUser | null) => canPlanVisits(user, ds) && allowed(user, "dispatch:edit");

const mustPlan = (c: VisitContext) => {
  if (!canPlanVisits(c.user, c.ds)) throw new ForbiddenError("You cannot plan visits for this client.");
};
const mustAssign = (c: VisitContext) => {
  if (!canAssignVisits(c.user, c.ds)) throw new ForbiddenError("You cannot give visits to a technician.");
};

const tell = (c: VisitContext, userIds: string[], title: string, body: string, link: string) =>
  c.db.notification.createMany({ data: userIds.map((userId) => ({ companyId: c.ds.client.companyId, userId, title, body: body.slice(0, 500), link })) });

/** A visit that still has to be done. `tech`: a technician who works from "My work"; without one it waits for the office. */
export const logPlannedVisit = (ds: DsUser, fleet: Fleet, input: LogVisitInput, tech?: { id: string; fullName: string }) =>
  recordsService.save(
    dsDbFor(ds),
    ds,
    fleet,
    null,
    {
      type: input.type,
      vid: input.vehicle,
      date: input.date,
      time: "",
      status: "Scheduled",
      techName: tech?.fullName ?? "",
      po: "",
      device: "",
      newDevice: "",
      deviceOwner: "",
      removeTo: "",
      leaving: false,
      tampering: [],
      checks: {},
      hwCheck: {},
      notes: input.note,
      location: "",
      gps: null,
      sig: null,
    },
    tech && { extra: { assignedTo: { id: tech.id, name: tech.fullName } } },
  );

const jobsOf = async (db: AppDb, ids: string[]) =>
  new Map(
    (
      await db.workOrder.findMany({
        where: { id: { in: ids } },
        select: {
          id: true,
          status: true,
          appointments: { where: { status: { not: "CANCELLED" } }, orderBy: { scheduledStart: "desc" }, take: 1, select: { technician: { select: { id: true, fullName: true } } } },
        },
      })
    ).map((j) => [j.id, j]),
  );

/** The open visit, as long as nobody has started it. */
async function openVisit(c: VisitContext, code: string) {
  const r = await dsDbFor(c.ds).serviceRecord.findFirst({ where: { code, archived: false } });
  if (!r) throw new NotFoundError("Visit", code);
  const link = jobOf(r.extra);
  const job = link ? (await jobsOf(c.db, [link.id])).get(link.id) : undefined;
  const state = stateOf(!!assignedTo(r.extra), r.status, link ? (job?.status ?? null) : undefined);
  if (r.submittedAt || r.status !== "Scheduled" || state === "WORKING" || state === "DONE")
    throw new ConflictError("The work on this visit has already started, so it cannot be changed here.");
  // A cancelled job is not used again: the next assignment makes a new one.
  return { r, job: link && job && job.status !== "CANCELLED" ? link : null, had: job?.appointments[0]?.technician.id ?? assignedTo(r.extra)?.id };
}

export const visitsService = {
  /** Technicians of the technician app, and Core9's own of the DriveSense service. */
  async technicians(db: AppDb): Promise<VisitTechnician[]> {
    const people = await db.user.findMany({
      where: { isActive: true, role: { in: ["TECHNICIAN", "STANDARD_USER"] } },
      orderBy: { fullName: "asc" },
      select: { id: true, fullName: true, email: true, role: true, transporters: true },
    });
    return people
      .filter((p) => p.role === "TECHNICIAN" || isCore9Email(p.email, env.CORE9_DOMAINS))
      .map((p) => ({ id: p.id, name: p.fullName, app: p.role === "TECHNICIAN", transporters: p.transporters }));
  },

  /** The visits of the picked client and fleets that still have to be done, the earliest day first. */
  async list(c: VisitContext, fleet: Fleet): Promise<PlannedVisit[]> {
    mustPlan(c);
    const rows = await dsDbFor(c.ds).serviceRecord.findMany({
      where: { archived: false, submittedAt: null, status: { in: ["Scheduled", "In progress"] } },
      select: { code: true, vid: true, plate: true, type: true, date: true, time: true, notes: true, status: true, techName: true, createdBy: true, extra: true },
      orderBy: [{ date: "asc" }, { createdAt: "asc" }],
    });
    const shown = new Map(fleet.fVehicles.map((v) => [v.id, v]));
    const jobs = await jobsOf(c.db, rows.flatMap((r) => jobOf(r.extra)?.id ?? []));
    const today = todayIn(c.ds.client.timeZone);
    return rows.flatMap((r): PlannedVisit[] => {
      const given = assignedTo(r.extra);
      const v = r.vid ? shown.get(r.vid) : undefined;
      // A visit somebody is logging on their own was never planned.
      if (!v || (r.status !== "Scheduled" && !given)) return [];
      const link = jobOf(r.extra);
      const job = link ? jobs.get(link.id) : undefined;
      const state = stateOf(!!given, r.status, link ? (job?.status ?? null) : undefined);
      // The Dispatch board can hand the job to somebody else: the board is right then.
      const on = job?.appointments[0]?.technician;
      const date = r.date?.toISOString().slice(0, 10) ?? "";
      return [
        {
          code: r.code,
          vid: v.id,
          plate: v.plate,
          transporter: v.transporter || null,
          type: r.type,
          date,
          time: r.time ?? "",
          note: r.notes ?? "",
          loggedBy: r.createdBy,
          technician: state === "WAITING" ? null : on ? { id: on.id, name: on.fullName } : given,
          job: state === "WAITING" ? null : link,
          state,
          late: !!date && date < today && (state === "WAITING" || state === "GIVEN"),
        },
      ];
    });
  },

  /** Step 1: write down that a vehicle needs a visit. Somebody who may not assign tells the office with it. */
  async log(c: VisitContext, input: LogVisitInput): Promise<{ code: string; plate: string }> {
    mustPlan(c);
    if (input.date < todayIn(c.ds.client.timeZone)) throw new BadRequestError("Choose today or a later day.", { date: ["Choose today or a later day."] });
    const fleet = await loadFleet({ ...c.ds, viewFleets: [] });
    const v = fleet.fVehicles.find((x) => x.id === input.vehicle);
    if (!v) throw new BadRequestError("Choose a vehicle of this client.", { vehicle: ["Choose a vehicle of this client."] });
    const same = await dsDbFor(c.ds).serviceRecord.findFirst({
      where: { vid: v.id, type: input.type, archived: false, submittedAt: null, status: { in: ["Scheduled", "In progress"] } },
      select: { id: true },
    });
    if (same) throw new ConflictError(`${v.plate} already has an open visit for this.`);
    const r = await logPlannedVisit(c.ds, fleet, input);
    if (!canAssignVisits(c.user, c.ds)) {
      const office = await c.db.user.findMany({ where: { role: { in: ["ADMIN", "DISPATCHER"] }, isActive: true, id: { not: c.user.id } }, select: { id: true } });
      await tell(c, office.map((u) => u.id), `Visit to assign: ${v.plate}`, [kindOfVisit(input.type).label, input.note].filter(Boolean).join(", "), "/ds/visit/plan");
    }
    return { code: r.code, plate: v.plate };
  },

  /**
   * Step 2: give the visit to a technician, or to another one. With the technician app it becomes a job at that hour;
   * a DriveSense technician finds it under "My work". They are told, and so is the one who had it before.
   */
  async assign(c: VisitContext, input: AssignVisitInput): Promise<{ message: string }> {
    mustAssign(c);
    if (input.date < todayIn(c.ds.client.timeZone)) throw new BadRequestError("Choose today or a later day.", { date: ["Choose today or a later day."] });
    if (fromCompanyTime(`${input.date}T${input.time}`, c.ds.client.timeZone).getTime() < Date.now() - 5 * 60_000)
      throw new BadRequestError("That time has passed. Choose a later one.", { time: ["That time has passed."] });
    const tech = (await this.technicians(c.db)).find((t) => t.id === input.technicianId);
    if (!tech) throw new NotFoundError("Technician", input.technicianId);
    const { r, job, had } = await openVisit(c, input.code);
    const car = await dsDbFor(c.ds).vehicle.findFirst({ where: { code: r.vid ?? "" }, select: { transporter: true } });
    if (tech.transporters.length && !inScope(car?.transporter ?? null, tech.transporters)) throw new BadRequestError(`${tech.name} does not work on this transporter.`);
    const kind = kindOfVisit(r.type);
    const title = `${kind.job} ${r.plate}`;

    let link: Job | null = null;
    if (tech.app)
      link = await c.db.$withTx(async () => {
        const on =
          job ??
          (await workOrdersService.create(c.db, c.user, {
            customerId: c.ds.client.id,
            addressId: "",
            assetId: "",
            title,
            description: [r.notes, car?.transporter && `Transporter: ${car.transporter}`].filter(Boolean).join("\n"),
            priority: r.type === "Redo Service" ? "HIGH" : "MEDIUM",
            dueDate: "",
            checklistTemplateId: "",
          }));
        await schedulingService.schedule(c.db, c.user, on.id, { technicianId: tech.id, start: `${input.date}T${input.time}`, durationMin: VISIT_MIN });
        return { id: on.id, number: on.number };
      });
    else if (job) await workOrdersService.changeStatus(c.db, c.user, job.id, { status: "CANCELLED", reason: `The visit went to ${tech.name}` });

    // eslint-disable-next-line @typescript-eslint/no-unused-vars -- the old job is left out
    const { job: _old, ...rest } = (r.extra ?? {}) as Record<string, unknown>;
    await withAuditNote({ action: `Gave the visit to ${tech.name}`, label: `${r.plate} · ${r.type}`, byName: c.user.fullName }, () =>
      dsDbFor(c.ds).serviceRecord.update({
        where: { id: r.id },
        data: {
          techName: tech.name,
          date: new Date(`${input.date}T00:00:00Z`),
          time: input.time,
          extra: { ...rest, assignedTo: { id: tech.id, name: tech.name }, ...(link && { job: link }) } as Prisma.InputJsonValue,
        },
      }),
    );
    const when = `${input.date.split("-").reverse().join("/")} ${input.time}`;
    await tell(c, [tech.id], `${kind.label}: ${r.plate}`, [when, r.notes].filter(Boolean).join(", "), link ? `/my-jobs/${link.id}` : "/ds/field");
    if (had && had !== tech.id) await tell(c, [had], `No longer yours: ${r.plate}`, `This visit went to ${tech.name}.`, tech.app ? "/my-jobs" : "/ds/field");
    return { message: `${r.plate} given to ${tech.name}, ${when}.` };
  },

  /** The visit is not needed any more. The record is kept in the archive, and the technician is told. */
  async cancel(c: VisitContext, input: CancelVisitInput): Promise<{ plate: string }> {
    mustAssign(c);
    const { r, job, had } = await openVisit(c, input.code);
    if (job) await workOrdersService.changeStatus(c.db, c.user, job.id, { status: "CANCELLED", reason: input.reason });
    await recordsService.archive(dsDbFor(c.ds), c.ds, r.code, `Visit cancelled: ${input.reason}`);
    if (had) await tell(c, [had], `Cancelled: ${r.plate}`, input.reason, job ? "/my-jobs" : "/ds/field");
    return { plate: r.plate ?? "" };
  },
};
