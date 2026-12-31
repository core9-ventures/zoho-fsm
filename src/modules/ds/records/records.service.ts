import "server-only";
import { randomUUID } from "node:crypto";
import type { z } from "zod";
import { Prisma } from "@prisma/client";
import type { CurrentUser } from "@/lib/ds/auth";
import { newVehicleFleet } from "@/lib/ds/clients";
import type { Fix } from "@/lib/geo";
import { withAuditNote, type AppDb } from "@/lib/ds/db";
import { BadRequestError, ConflictError, NotFoundError } from "@/lib/ds/errors";
import { exifGps } from "@/lib/ds/exif";
import { saveFile } from "@/lib/ds/storage";
import { devicesService, type DeviceState } from "@/modules/ds/devices";
import type { Fleet } from "@/modules/ds/fleet";
import { plateId, vehiclesService } from "@/modules/ds/vehicles";
import { fsmKindOf } from "./records.kind";
import { effectsPlan, isFromList, isHistory, moduleOf, validate } from "./records.rules";
import type { oldInstallationSchema, RecordInput, StartInput } from "./records.schema";
import { holdsMany } from "./visit-photos";
import { canAddOldInstallations, isFieldTech, momentOf, pointOf, withTrack } from "./records.track";

const blank = (s?: string | null) => (s ? s : null);
const json = (v: unknown) => (v == null ? Prisma.JsonNull : (v as Prisma.InputJsonValue));
const iso = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);

async function getOrThrow(db: AppDb, code: string) {
  const r = await db.serviceRecord.findFirst({ where: { code } });
  if (!r) throw new NotFoundError("Record", code);
  return r;
}

/** A locked record can only change after it is unlocked for correction (legacy forms.js:230). */
function assertEditable(r: { locked: boolean; correction: unknown; archived: boolean }) {
  if (r.archived) throw new ConflictError("This record is archived.", undefined, "ARCHIVED");
  if (r.locked && !r.correction)
    throw new ConflictError(
      "This record is submitted and locked. Unlock it for correction first.",
      undefined,
      "LOCKED",
    );
}

export const recordsService = {
  /** Create or update a record (draft, scheduled or in progress). legacy forms.js:170-180 saveRecord. */
  async save(
    db: AppDb,
    user: CurrentUser,
    fleet: Fleet,
    code: string | null,
    input: RecordInput,
    /** New records only: who drafted it (the chatbot marks its drafts "to verify"). */
    origin?: { needsVerify?: boolean; draftBy?: string; pastedFrom?: string; chatText?: string; extra?: Prisma.InputJsonObject },
    /** The technician starts work on this visit now. */
    begin?: StartInput,
  ) {
    let v: { id: string; plate: string } | undefined = fleet.vmap[input.vid];
    // An installation on a plate that is not in the fleet yet adds that vehicle (active, with transporter and region).
    if (!v && input.newVehicle && (input.type === "New Installation" || input.type === "Reinstallation")) {
      const nv = input.newVehicle;
      const known = fleet.vmap[plateId(nv.plate)];
      if (known) v = known;
      else {
        const made = await vehiclesService.create(db, user, {
          plate: nv.plate,
          transporter: nv.transporter,
          region: nv.region,
          fleet: nv.fleet ?? newVehicleFleet(user.client),
          reason: `Added while logging ${input.type}`,
        });
        v = { id: made.code, plate: made.plate };
      }
    }
    if (!v) throw new BadRequestError("Select a vehicle from the fleet.", { vid: ["Select a vehicle from the fleet"] });
    const data = {
      type: input.type,
      module: moduleOf(input.type),
      vid: v.id,
      plate: v.plate,
      date: new Date(`${input.date}T00:00:00Z`),
      time: blank(input.time),
      techName: blank(input.techName),
      po: blank(input.po),
      device: blank(input.device),
      newDevice: blank(input.newDevice),
      removeTo: blank(input.removeTo),
      leaving: input.leaving,
      tampering: input.tampering,
      checks: input.checks as Prisma.InputJsonValue,
      hwCheck: input.hwCheck as Prisma.InputJsonValue,
      notes: blank(input.notes),
      location: blank(input.location),
      gps: json(input.gps ?? null),
      sig: json(input.sig ?? null),
    };
    const owner = input.deviceOwner || null;
    const started = (extra: object) => (begin ? withTrack(extra, { start: pointOf(user, begin.fix, momentOf(begin.at)) }) : extra) as Prisma.InputJsonValue;
    if (!code) {
      const newCode = `pt-${randomUUID().replace(/-/g, "").slice(0, 12)}`;
      return withAuditNote(
        {
          action: origin?.draftBy ? `Drafted from a ${origin.draftBy.toLowerCase()} message` : "Created a record",
          label: `${v.plate} · ${input.type}`,
          byName: user.fullName,
        },
        () =>
          db.serviceRecord.create({
            data: {
              ...data,
              companyId: user.client.companyId,
              customerId: user.client.id,
              code: newCode,
              status: input.status,
              source: "PORTAL",
              createdBy: user.fullName,
              ...(origin ?? {}),
              extra: started({ ...(owner && { deviceOwner: owner }), ...origin?.extra }),
            },
          }),
      );
    }
    const r = await getOrThrow(db, code);
    assertEditable(r);
    const corr = r.correction as { reason?: string } | null;
    return withAuditNote(
      {
        action: corr ? "Corrected a locked record" : "Updated a record",
        label: `${v.plate} · ${input.type}`,
        reason: corr?.reason,
        byName: user.fullName,
      },
      // A corrected record keeps its status (Submitted) until it is re-submitted.
      () =>
        db.serviceRecord.update({
          where: { id: r.id },
          data: {
            ...data,
            extra: started({ ...((r.extra ?? {}) as object), deviceOwner: owner }),
            ...(r.status === "Submitted" ? {} : { status: input.status }),
          },
        }),
    );
  },

  /**
   * An installation done before this app. Submitted and locked at once, and marked as history: no device moves, the
   * vehicle stays as it is, and it is not billed.
   */
  async addOld(db: AppDb, user: CurrentUser, fleet: Fleet, input: z.output<typeof oldInstallationSchema>) {
    const v = fleet.vOk(input.vid) ? fleet.vmap[input.vid] : undefined;
    if (!v) throw new BadRequestError("Choose a vehicle of this client.", { vid: ["Choose a vehicle of this client"] });
    const date = new Date(`${input.date}T00:00:00Z`);
    if (Number.isNaN(date.getTime()) || iso(date) !== input.date) throw new BadRequestError("Enter a real date.", { date: ["Enter a real date"] });
    if (input.date > fleet.today) throw new BadRequestError("This date is still to come.", { date: ["This date is still to come"] });
    if (input.type === "Device Replacement" && !input.newDevice)
      throw new BadRequestError("Enter the device that was put in.", { newDevice: ["Enter the device that was put in"] });
    if (fleet.live.some((r) => r.vid === v.id && r.type === input.type && r.date === input.date))
      throw new ConflictError("This vehicle already has this work on this date.", { date: ["Already recorded"] });
    return withAuditNote({ action: "Added an old installation", label: `${v.plate} · ${input.type}`, byName: user.fullName }, () =>
      db.serviceRecord.create({
        data: {
          companyId: user.client.companyId,
          customerId: user.client.id,
          code: `oi-${randomUUID().replace(/-/g, "").slice(0, 12)}`,
          type: input.type,
          module: moduleOf(input.type),
          vid: v.id,
          plate: v.plate,
          date,
          status: "Submitted",
          locked: true,
          techName: blank(input.techName),
          device: input.device,
          newDevice: input.type === "Device Replacement" ? blank(input.newDevice) : null,
          notes: blank(input.notes),
          src: "Old installation",
          source: "PORTAL",
          createdBy: user.fullName,
          submittedAt: new Date(),
          submittedBy: user.fullName,
          extra: { history: true },
        },
      }),
    );
  },

  /** Validation errors for submitting (empty = ready). */
  async check(db: AppDb, fleet: Fleet, code: string) {
    const r = await getOrThrow(db, code);
    const cats = await db.attachment.findMany({
      where: { entityType: "RECORD", entityId: r.id },
      select: { category: true },
    });
    const missing = Array.isArray((r.extra as { evidenceMissing?: { cat?: string }[] })?.evidenceMissing)
      ? ((r.extra as { evidenceMissing: { cat?: string }[] }).evidenceMissing
          .map((e) => e.cat)
          .filter(Boolean) as string[])
      : [];
    return validate(
      {
        fromList: isFromList(r.extra),
        type: r.type,
        vid: r.vid,
        device: r.device,
        newDevice: r.newDevice,
        deviceOwner: ((r.extra ?? {}) as { deviceOwner?: string }).deviceOwner ?? "",
        techName: r.techName,
        tampering: r.tampering,
        sig: r.sig as { tech?: string; customer?: string } | null,
        correction: r.correction,
        hasLinks: Object.keys((r.links ?? {}) as object).length > 0,
        evidenceCats: [...cats.map((c) => c.category ?? ""), ...missing],
      },
      !!(r.vid && fleet.vmap[r.vid]),
    );
  },

  /**
   * Submit and lock (legacy forms.js:193-207). On the FIRST submission the record's effects run (devices installed /
   * removed, vehicle activated, hardware ticks) — all in one transaction with the record itself.
   */
  async submit(db: AppDb, user: CurrentUser, fleet: Fleet, code: string, fix?: Fix | null, at?: string) {
    const errs = await recordsService.check(db, fleet, code);
    if (errs.length) throw new BadRequestError(`Cannot submit yet: ${errs.join("; ")}`, { _: errs });
    const r = await getOrThrow(db, code);
    if (r.status === "Submitted" && r.locked && !r.correction)
      throw new ConflictError("This record is already submitted.");
    const firstSubmit = !r.submittedAt && !isHistory(r.extra);
    const tech = firstSubmit && isFieldTech(user);
    if (tech && !fix) throw new BadRequestError("Turn on your location and allow it, so we can record where you are.");
    const wasCorrection = r.correction as { reason?: string } | null;

    return db.$withTx(async () => {
      await withAuditNote(
        {
          action: wasCorrection ? "Re-submitted a corrected record" : "Submitted and locked a record",
          label: `${r.plate} · ${r.type}`,
          reason: wasCorrection?.reason,
          byName: user.fullName,
        },
        () =>
          db.serviceRecord.update({
            where: { id: r.id },
            data: {
              status: "Submitted",
              locked: true,
              ...(firstSubmit ? { submittedAt: new Date(), submittedBy: user.fullName } : {}),
              ...(tech ? { extra: withTrack(r.extra, { end: pointOf(user, fix, momentOf(at)) }) as Prisma.InputJsonValue } : {}),
              ...(wasCorrection
                ? {
                    correction: Prisma.JsonNull,
                    corrections: [
                      ...((r.corrections ?? []) as object[]),
                      { ...(wasCorrection as object), closedAt: Date.now() },
                    ] as Prisma.InputJsonValue,
                  }
                : {}),
            },
          }),
      );
      if (firstSubmit) await recordsService.applyEffects(db, user, fleet, r);
      await recordsService.challanToNote(db, user, r);
      // Approved correction requests for this record are done.
      const approved = await db.correction.findMany({ where: { recordCode: r.code, status: "Approved" } });
      for (const c of approved)
        await withAuditNote(
          { action: "Closed a correction", label: `${r.plate} · ${r.type}`, byName: user.fullName },
          () => db.correction.update({ where: { id: c.id }, data: { status: "Closed", closedAt: new Date() } }),
        );
      return { code: r.code };
    });
  },

  /**
   * The delivery challan photographed at the visit is also the delivery note the billing pack merges: it is kept as a
   * note linked to this record (once per picture, so re-submitting after a correction adds nothing twice).
   */
  async challanToNote(
    db: AppDb,
    user: CurrentUser,
    r: { id: string; code: string; vid: string | null; plate: string | null },
  ) {
    const pics = await db.attachment.findMany({
      where: { entityType: "RECORD", entityId: r.id, category: "Delivery challan", kind: "PHOTO" },
      select: { id: true, fileName: true },
    });
    for (const a of pics) {
      if (await db.deliveryNote.findFirst({ where: { attachmentId: a.id }, select: { id: true } })) continue;
      await db.deliveryNote.create({
        data: {
          companyId: user.client.companyId,
          customerId: user.client.id,
          code: `dnr${a.id}`,
          attachmentId: a.id,
          recordCodes: [r.code],
          vids: r.vid ? [r.vid] : [],
          files: [a.fileName],
          byName: user.fullName,
        },
      });
    }
  },

  /** legacy forms.js:208-219, run as a plan (see records.rules effectsPlan). */
  async applyEffects(
    db: AppDb,
    user: CurrentUser,
    fleet: Fleet,
    r: {
      code: string;
      type: string;
      vid: string | null;
      plate: string | null;
      date: Date | null;
      device: string | null;
      newDevice: string | null;
      removeTo: string | null;
      leaving: boolean;
      hwCheck: unknown;
      extra?: unknown;
    },
  ) {
    const v = r.vid ? fleet.vmap[r.vid] : undefined;
    const serials = [r.device, r.newDevice].filter((s): s is string => !!s);
    const [life, movesIn] = await Promise.all([
      db.lifecycleEvent.findMany({ where: { serial: { in: serials } }, select: { serial: true } }),
      db.deviceMove.findMany({ where: { serial: { in: serials }, to: "Installed" }, select: { serial: true } }),
    ]);
    const hist = new Set([...life.map((x) => x.serial), ...movesIn.map((x) => x.serial)]);
    const plan = effectsPlan(
      {
        type: r.type,
        vid: r.vid,
        plate: r.plate,
        date: iso(r.date),
        device: r.device,
        newDevice: r.newDevice,
        removeTo: r.removeTo,
        leaving: r.leaving,
        hwCheck: (r.hwCheck ?? {}) as Record<string, string>,
        deviceOwner: ((r.extra ?? {}) as { deviceOwner?: string }).deviceOwner ?? null,
      },
      {
        vehicle: v ? { id: v.id, inFleet: v.inFleet, hw: v.hw } : null,
        installedOnVehicle: (v?.devices ?? []).map((d) => ({ serial: d.serial, type: d.type ?? "" })),
        hasHistory: (s) => hist.has(s),
      },
    );
    // Device states as the portal shows them (derived), updated as the plan moves them.
    const states = new Map<string, DeviceState>();
    const stateOf = (serial: string): DeviceState | undefined => {
      if (states.has(serial)) return states.get(serial);
      const d = fleet.dmap[serial];
      return d ? { serial, stage: d.stage ?? null, vid: d.vid ?? null, location: d.location ?? null } : undefined;
    };
    for (const step of plan) {
      if (step.kind === "ensureDevice") {
        const created = await devicesService.ensure(db, user, step.serial, step.reason, step.ownership);
        if (created) states.set(step.serial, created);
      } else if (step.kind === "owner") {
        await devicesService.setOwnership(db, user, step.serial, step.ownership, step.reason);
      } else if (step.kind === "move") {
        const cur = stateOf(step.serial);
        if (!cur) continue; // legacy moveDevice: an unknown device is skipped
        states.set(
          step.serial,
          await devicesService.move(db, user, cur, step.to, {
            vid: step.vid,
            reason: step.reason,
            recordCode: r.code,
            event: step.event,
          }),
        );
      } else if (step.kind === "vehicle" && v) {
        await vehiclesService.change(db, user, v.id, step.changes, { action: step.action, reason: step.reason });
      }
    }
    return plan;
  },

  /**
   * A vehicle's device goes for repair and a Core9 device is fitted in its place. Logged as a submitted Device
   * Replacement record (so the vehicle stays in the active fleet and the swap shows under Installation), the old device
   * moved to the repair stage (unless it is already there) and the Core9 device installed on the vehicle.
   */
  async loanSwap(
    db: AppDb,
    user: CurrentUser,
    fleet: Fleet,
    input: { vid: string; oldSerial: string; newSerial: string; removeTo: string; reason: string; date: string },
  ) {
    const v = fleet.vmap[input.vid];
    if (!v) throw new NotFoundError("Vehicle", input.vid);
    if (input.newSerial === input.oldSerial)
      throw new BadRequestError("The Core9 device must be a different device.", {
        replacement: ["Use a different device"],
      });
    const nd = fleet.dmap[input.newSerial];
    if (nd?.stage === "Installed" && nd.vid !== v.id)
      throw new ConflictError(
        `Device ${input.newSerial} is already fitted on ${fleet.vmap[nd.vid ?? ""]?.plate ?? "another vehicle"}.`,
        { replacement: ["Already fitted on another vehicle"] },
      );
    const why = `Device Replacement on ${v.plate} (${input.date})`;
    return db.$withTx(async () => {
      const code = `pt-${randomUUID().replace(/-/g, "").slice(0, 12)}`;
      await withAuditNote(
        {
          action: "Logged a Core9 device fitted while the vehicle's device is repaired",
          label: `${v.plate}`,
          reason: input.reason,
          byName: user.fullName,
        },
        () =>
          db.serviceRecord.create({
            data: {
              companyId: user.client.companyId,
              customerId: user.client.id,
              code,
              type: "Device Replacement",
              module: moduleOf("Device Replacement"),
              vid: v.id,
              plate: v.plate,
              date: new Date(`${input.date}T00:00:00Z`),
              device: input.oldSerial,
              newDevice: input.newSerial,
              removeTo: input.removeTo,
              notes: input.reason,
              status: "Submitted",
              locked: true,
              submittedAt: new Date(),
              submittedBy: user.fullName,
              source: "PORTAL",
              createdBy: user.fullName,
              extra: { deviceOwner: "Core9-owned", loan: true },
            },
          }),
      );
      const created = await devicesService.ensure(db, user, input.newSerial, `Registered during ${why}`, "Core9-owned");
      await devicesService.setOwnership(db, user, input.newSerial, "Core9-owned", `Owner set during ${why}`);
      const od = fleet.dmap[input.oldSerial];
      if (od && od.stage === "Installed")
        await devicesService.move(
          db,
          user,
          { serial: od.serial, stage: od.stage ?? null, vid: od.vid ?? null, location: od.location ?? null },
          input.removeTo,
          { vid: null, reason: why, recordCode: code, event: input.removeTo },
        );
      const cur: DeviceState = created ?? {
        serial: input.newSerial,
        stage: nd?.stage ?? null,
        vid: nd?.vid ?? null,
        location: nd?.location ?? null,
      };
      await devicesService.move(db, user, cur, "Installed", {
        vid: v.id,
        reason: why,
        recordCode: code,
        event: "Installed (replacement)",
      });
      if (!v.inFleet)
        await vehiclesService.change(
          db,
          user,
          v.id,
          { status: "Active" },
          { action: "Back in the active fleet", reason: why },
        );
      return { code, plate: v.plate };
    });
  },

  /** Unlock a submitted record for correction (legacy forms.js:230-234). Needs `approve`. */
  async unlock(db: AppDb, user: CurrentUser, code: string, reason: string) {
    const r = await getOrThrow(db, code);
    if (!r.locked) throw new ConflictError("This record is not locked.");
    return db.$withTx(async () => {
      await withAuditNote(
        { action: "Unlocked a record for correction", label: `${r.plate} · ${r.type}`, reason, byName: user.fullName },
        () =>
          db.serviceRecord.update({
            where: { id: r.id },
            data: { locked: false, correction: { by: user.fullName, at: Date.now(), reason } },
          }),
      );
      const open = await db.correction.findMany({ where: { recordCode: r.code, status: "Open" } });
      for (const c of open)
        await withAuditNote(
          { action: "Approved a correction", label: `${r.plate} · ${r.type}`, reason, byName: user.fullName },
          () =>
            db.correction.update({
              where: { id: c.id },
              data: { status: "Approved", decidedBy: user.fullName, decidedAt: new Date() },
            }),
        );
    });
  },

  /** Ask an admin to correct a locked record (legacy forms.js:235-236). */
  async requestCorrection(db: AppDb, user: CurrentUser, code: string, reason: string) {
    const r = await getOrThrow(db, code);
    return withAuditNote(
      { action: "Requested a correction", label: `${r.plate} · ${r.type}`, reason, byName: user.fullName },
      () =>
        db.correction.create({
          data: {
            companyId: user.client.companyId,
            customerId: user.client.id,
            code: `cr-${randomUUID().replace(/-/g, "").slice(0, 12)}`,
            recordCode: r.code,
            plate: r.plate,
            type: r.type,
            reason,
            byName: user.fullName,
            at: new Date(),
            status: "Open",
          },
        }),
    );
  },

  /** Reject an open correction request (Admin › Corrections). */
  async decideCorrection(db: AppDb, user: CurrentUser, id: string, decision: "Rejected", note: string) {
    const c = await db.correction.findFirst({ where: { id } });
    if (!c) throw new NotFoundError("Correction", id);
    return withAuditNote(
      { action: "Rejected a correction", label: `${c.plate} · ${c.type}`, reason: note, byName: user.fullName },
      () =>
        db.correction.update({
          where: { id },
          data: { status: decision, decision: note, decidedBy: user.fullName, decidedAt: new Date() },
        }),
    );
  },

  /** Archive: leaves lists and counts, never deleted (legacy forms.js:237-238). */
  async archive(db: AppDb, user: CurrentUser, code: string, reason: string) {
    const r = await getOrThrow(db, code);
    return withAuditNote(
      { action: "Archived a record", label: `${r.plate} · ${r.type}`, reason, byName: user.fullName },
      () => db.serviceRecord.update({ where: { id: r.id }, data: { archived: true, archivedReason: reason } }),
    );
  },

  /** Bring an archived record back into lists and counts. */
  async restore(db: AppDb, user: CurrentUser, code: string, reason: string) {
    const r = await getOrThrow(db, code);
    if (!r.archived) throw new ConflictError("This record is not archived.");
    return withAuditNote(
      { action: "Restored a record", label: `${r.plate} · ${r.type}`, reason, byName: user.fullName },
      () => db.serviceRecord.update({ where: { id: r.id }, data: { archived: false, archivedReason: null } }),
    );
  },

  /** Attach a photo, video or PDF to a record (legacy forms.js:152-165). */
  async addEvidence(
    db: AppDb,
    user: CurrentUser,
    code: string,
    file: File,
    category: string,
    gps?: { lat: number; lng: number } | null,
    /** The labeled box (visit-photos.ts). */
    slot: string | null = null,
  ) {
    const r = await getOrThrow(db, code);
    // Core9 may add a picture to an old installation at any time: it is only proof of the past.
    if (!isHistory(r.extra) || r.archived || !canAddOldInstallations(user)) assertEditable(r);
    // The phone's position from the photo itself when the browser did not send one (read before compression).
    if (!gps && /jpe?g/i.test(file.type)) gps = exifGps(new Uint8Array(await file.arrayBuffer()));
    // FSM keeps uploads under the company folder.
    const stored = await saveFile(user.client.companyId, file, { compress: file.type.startsWith("image/") });
    const kind = fsmKindOf(stored.contentType);
    return withAuditNote(
      { action: "Attached evidence", label: `${r.plate} · ${r.type}`, byName: user.fullName },
      async () => {
        const a = await db.attachment.create({
          data: {
            companyId: user.client.companyId,
            customerId: user.client.id,
            entityType: "RECORD",
            entityId: r.id,
            fileName: file.name || "capture",
            storageKey: stored.key,
            thumbKey: stored.thumbKey ?? null,
            contentType: stored.contentType,
            sizeBytes: stored.size,
            kind,
            category,
            slot,
            latitude: gps?.lat ?? null,
            longitude: gps?.lng ?? null,
          },
        });
        // Taking a labeled photo (or a part's video) again replaces the old one, as on the installation form.
        if (slot && !holdsMany(slot))
          await db.attachment.deleteMany({ where: { entityType: "RECORD", entityId: r.id, slot, id: { not: a.id } } });
        // First GPS fix on the record comes from the first geotagged photo (legacy forms.js:162).
        if (gps && !r.gps)
          await db.serviceRecord.update({
            where: { id: r.id },
            data: { gps: { lat: +gps.lat.toFixed(6), lng: +gps.lng.toFixed(6), src: `From photo ${file.name}` } },
          });
        return a;
      },
    );
  },

  async removeEvidence(db: AppDb, user: CurrentUser, code: string, attachmentId: string) {
    const r = await getOrThrow(db, code);
    assertEditable(r);
    const a = await db.attachment.findFirst({ where: { id: attachmentId, entityType: "RECORD", entityId: r.id } });
    if (!a) throw new NotFoundError("File", attachmentId);
    // Soft delete: the file stays on disk and in the audit trail.
    return withAuditNote({ action: "Removed evidence", label: `${r.plate} · ${r.type}`, byName: user.fullName }, () =>
      db.attachment.delete({ where: { id: a.id } }),
    );
  },
};
