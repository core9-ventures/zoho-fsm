/**
 * ds-job's work tables: service records (ds-job `Record` → FSM `ServiceRecord`), device moves, lifecycle events,
 * tickets, corrections and data checks. Every row keeps its ds-job id; the client becomes the FSM customer.
 *
 * Light checks (listed as clashes for a person to look at; the rows are still moved):
 *  - a service record whose vehicle id has no Vehicle in the same ds-job client,
 *  - a device move or lifecycle event whose serial has no Device in the same ds-job client,
 *  - the same code twice in one client (unique in ds-job, so it should not happen).
 * Details name the row by id or code only, never by plate or serial.
 */
import { Prisma } from "@prisma/client";
import { clientRows, compact, customerOf, rows, stamps, syncById, wanted, type Ctx } from "./context";

type Stamped = { id: string; clientId: string; createdAt: Date; updatedAt: Date; deletedAt: Date | null; createdById: string | null; updatedById: string | null };
type Json = Prisma.JsonValue;

type RecordRow = Stamped & {
  code: string; module: string; type: string; vid: string | null; plate: string | null; date: Date | null; time: string | null;
  status: string; techName: string | null; po: string | null; device: string | null; deviceModel: string | null;
  newDevice: string | null; removeTo: string | null; leaving: boolean; imei: string | null; mount: string | null;
  location: string | null; tampering: string[] | null; checks: Json; hwCheck: Json; links: Json; gps: Json; sig: Json;
  media: Json; validation: Json; notes: string | null; src: string | null; source: string | null; locked: boolean;
  archived: boolean; archivedReason: string | null; voided: boolean; dupOf: string | null; needsVerify: boolean;
  draftBy: string | null; pastedFrom: string | null; chatText: string | null; invoiceId: string | null; billing: Json;
  correction: Json; corrections: Json; submittedAt: Date | null; submittedBy: string | null; sdfAttachmentId: string | null;
  extra: Json; createdBy: string | null;
};
type MoveRow = Stamped & {
  code: string; at: Date; byName: string | null; serial: string; from: string | null; to: string | null; vid: string | null;
  reason: string | null; vendor: string | null; location: string | null; recordCode: string | null; batch: string | null; event: string | null;
};
type LifecycleRow = Stamped & { serial: string; date: Date; event: string; vid: string | null; src: string | null };
type TicketRow = Stamped & {
  code: string; date: Date; closed: Date | null; status: string; plate: string | null; vid: string | null;
  tampering: string[] | null; kind: string; category: string; parent: string | null;
};
type CorrectionRow = Stamped & {
  code: string; recordCode: string; plate: string | null; type: string | null; reason: string; byName: string | null; at: Date;
  status: string; decidedBy: string | null; decidedAt: Date | null; decision: string | null; closedAt: Date | null;
};
type DataCheckRow = Stamped & { category: string; plate: string | null; vid: string | null; detail: string | null; severity: string };

/** A nullable Json column: SQL null must be written as Prisma.JsonNull. */
const jsonOrNull = (v: Json) => (v === null || v === undefined ? Prisma.JsonNull : (v as Prisma.InputJsonValue));
/** A required Json column: fall back to its default. */
const jsonOr = (v: Json, fallback: Prisma.InputJsonValue) => (v === null || v === undefined ? fallback : (v as Prisma.InputJsonValue));

/** "clientId|compacted key" sets, so vehicles and devices are looked up within their own client. */
const key = (clientId: string, v: string | null | undefined) => `${clientId}|${compact(v)}`;

/** Notes a clash for every code that appears more than once in the same client. */
function duplicateCodes(ctx: Ctx, table: string, list: { clientId: string; code: string }[]) {
  const seen = new Map<string, number>();
  for (const r of list) {
    const k = `${r.clientId}|${r.code}`;
    seen.set(k, (seen.get(k) ?? 0) + 1);
  }
  for (const [k, n] of seen) {
    if (n < 2) continue;
    const [clientId, code] = k.split("|");
    ctx.report.clash(table, `code ${code} appears ${n} times in client "${clientId}" (FSM keeps one)`);
  }
}

export async function importRecords(ctx: Ctx): Promise<void> {
  // Source vehicles (their plates fill visits that have none) and devices, for the reference checks.
  const vehicles = new Map(
    (await rows<{ clientId: string; code: string; plate: string }>(ctx, "Vehicle"))
      .filter((v) => wanted(ctx, v.clientId))
      .map((v) => [key(v.clientId, v.code), v.plate]),
  );
  /** The plate of a row: its own, else the one of its vehicle, so old visits are found by plate. */
  const plateOf = (r: { clientId: string; plate: string | null; vid: string | null }) =>
    r.plate?.trim() || (r.vid && vehicles.get(key(r.clientId, r.vid))) || null;
  const devices = new Set(
    (await rows<{ clientId: string; serial: string }>(ctx, "Device")).filter((d) => wanted(ctx, d.clientId)).map((d) => key(d.clientId, d.serial)),
  );

  // 1. Record → ServiceRecord
  {
    const table = "ServiceRecord";
    const src = await clientRows<RecordRow>(ctx, "Record");
    duplicateCodes(ctx, table, src);
    const data: Prisma.ServiceRecordUncheckedCreateInput[] = [];
    for (const r of src) {
      const customerId = customerOf(ctx, table, r.clientId, `record ${r.code}`);
      if (!customerId) {
        ctx.report.count(table, "skip");
        continue;
      }
      if (r.vid && !vehicles.has(key(r.clientId, r.vid))) ctx.report.clash(table, `record ${r.code}: its vehicle is not in the client's vehicle list`);
      data.push({
        id: r.id,
        companyId: ctx.companyId,
        customerId,
        workOrderId: null,
        code: r.code,
        module: r.module,
        type: r.type,
        vid: r.vid,
        plate: plateOf(r),
        date: r.date,
        time: r.time,
        status: r.status,
        techName: r.techName,
        po: r.po,
        device: r.device,
        deviceModel: r.deviceModel,
        newDevice: r.newDevice,
        removeTo: r.removeTo,
        leaving: r.leaving,
        imei: r.imei,
        mount: r.mount,
        location: r.location,
        tampering: r.tampering ?? [],
        checks: jsonOr(r.checks, {}),
        hwCheck: jsonOr(r.hwCheck, {}),
        links: jsonOr(r.links, {}),
        gps: jsonOrNull(r.gps),
        sig: jsonOrNull(r.sig),
        media: jsonOrNull(r.media),
        validation: jsonOrNull(r.validation),
        notes: r.notes,
        src: r.src,
        source: r.source ?? "PORTAL",
        locked: r.locked,
        archived: r.archived,
        archivedReason: r.archivedReason,
        voided: r.voided,
        dupOf: r.dupOf,
        needsVerify: r.needsVerify,
        draftBy: r.draftBy,
        pastedFrom: r.pastedFrom,
        chatText: r.chatText,
        invoiceId: r.invoiceId,
        billing: jsonOrNull(r.billing),
        correction: jsonOrNull(r.correction),
        corrections: jsonOr(r.corrections, []),
        submittedAt: r.submittedAt,
        submittedBy: r.submittedBy,
        sdfAttachmentId: r.sdfAttachmentId,
        extra: jsonOr(r.extra, {}),
        createdBy: r.createdBy,
        importedAt: ctx.importedAt,
        ...stamps(ctx, r),
      });
    }
    await syncById(ctx, table, ctx.dst.serviceRecord, data);
  }

  // 2. DeviceMove
  {
    const table = "DeviceMove";
    const src = await clientRows<MoveRow>(ctx, "DeviceMove");
    duplicateCodes(ctx, table, src);
    const data: Prisma.DeviceMoveUncheckedCreateInput[] = [];
    for (const r of src) {
      const customerId = customerOf(ctx, table, r.clientId, `device move ${r.code}`);
      if (!customerId) {
        ctx.report.count(table, "skip");
        continue;
      }
      if (!devices.has(key(r.clientId, r.serial))) ctx.report.clash(table, `device move ${r.code}: its device is not in the client's device list`);
      data.push({
        id: r.id,
        companyId: ctx.companyId,
        customerId,
        code: r.code,
        at: r.at,
        byName: r.byName,
        serial: r.serial,
        from: r.from,
        to: r.to,
        vid: r.vid,
        reason: r.reason,
        vendor: r.vendor,
        location: r.location,
        recordCode: r.recordCode,
        batch: r.batch,
        event: r.event,
        ...stamps(ctx, r),
      });
    }
    await syncById(ctx, table, ctx.dst.deviceMove, data);
  }

  // 3. LifecycleEvent
  {
    const table = "LifecycleEvent";
    const src = await clientRows<LifecycleRow>(ctx, "LifecycleEvent");
    const data: Prisma.LifecycleEventUncheckedCreateInput[] = [];
    for (const r of src) {
      const customerId = customerOf(ctx, table, r.clientId, `lifecycle event ${r.id}`);
      if (!customerId) {
        ctx.report.count(table, "skip");
        continue;
      }
      if (!devices.has(key(r.clientId, r.serial))) ctx.report.clash(table, `lifecycle event ${r.id}: its device is not in the client's device list`);
      data.push({
        id: r.id,
        companyId: ctx.companyId,
        customerId,
        serial: r.serial,
        date: r.date,
        event: r.event,
        vid: r.vid,
        src: r.src,
        ...stamps(ctx, r),
      });
    }
    await syncById(ctx, table, ctx.dst.lifecycleEvent, data);
  }

  // 4. Ticket
  {
    const table = "Ticket";
    const src = await clientRows<TicketRow>(ctx, "Ticket");
    duplicateCodes(ctx, table, src);
    const data: Prisma.TicketUncheckedCreateInput[] = [];
    for (const r of src) {
      const customerId = customerOf(ctx, table, r.clientId, `ticket ${r.code}`);
      if (!customerId) {
        ctx.report.count(table, "skip");
        continue;
      }
      data.push({
        id: r.id,
        companyId: ctx.companyId,
        customerId,
        code: r.code,
        date: r.date,
        closed: r.closed,
        status: r.status,
        plate: plateOf(r),
        vid: r.vid,
        tampering: r.tampering ?? [],
        kind: r.kind,
        category: r.category,
        parent: r.parent,
        importedAt: ctx.importedAt,
        ...stamps(ctx, r),
      });
    }
    await syncById(ctx, table, ctx.dst.ticket, data);
  }

  // 5. Correction
  {
    const table = "Correction";
    const src = await clientRows<CorrectionRow>(ctx, "Correction");
    duplicateCodes(ctx, table, src);
    const data: Prisma.CorrectionUncheckedCreateInput[] = [];
    for (const r of src) {
      const customerId = customerOf(ctx, table, r.clientId, `correction ${r.code}`);
      if (!customerId) {
        ctx.report.count(table, "skip");
        continue;
      }
      data.push({
        id: r.id,
        companyId: ctx.companyId,
        customerId,
        code: r.code,
        recordCode: r.recordCode,
        plate: r.plate,
        type: r.type,
        reason: r.reason,
        byName: r.byName,
        at: r.at,
        status: r.status,
        decidedBy: r.decidedBy,
        decidedAt: r.decidedAt,
        decision: r.decision,
        closedAt: r.closedAt,
        ...stamps(ctx, r),
      });
    }
    await syncById(ctx, table, ctx.dst.correction, data);
  }

  // 6. DataCheck
  {
    const table = "DataCheck";
    const src = await clientRows<DataCheckRow>(ctx, "DataCheck");
    const data: Prisma.DataCheckUncheckedCreateInput[] = [];
    for (const r of src) {
      const customerId = customerOf(ctx, table, r.clientId, `data check ${r.id}`);
      if (!customerId) {
        ctx.report.count(table, "skip");
        continue;
      }
      data.push({
        id: r.id,
        companyId: ctx.companyId,
        customerId,
        category: r.category,
        plate: r.plate,
        vid: r.vid,
        detail: r.detail,
        severity: r.severity,
        ...stamps(ctx, r),
      });
    }
    await syncById(ctx, table, ctx.dst.dataCheck, data);
  }
}
