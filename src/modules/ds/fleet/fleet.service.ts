import "server-only";
import { cache } from "react";
import { derive, inScope, type DerivedRecord, type DerivedVehicle, type TamperCase } from "./derive";
import { buildDeriveInput } from "./fleet.input";
import { dbFor, type CurrentUser } from "@/lib/ds/auth";
import { isAdminRole } from "@/lib/ds/roles";
import { todayIn } from "@/lib/ds/tz";
import { hiddenFromViewer, isOtherCustomer } from "./access";
import { fieldHidden } from "@/lib/ds/permissions";
import { NO_FLEET } from "@/lib/ds/client-access";
import { toDsDevice } from "@/lib/ds/devices-map";

/**
 * Loads one client's rows and runs derive() — once per request (React cache), shared by every page and widget.
 * "today" is the client's calendar day (Asia/Karachi for Unilever); the old portal used the UTC date, which was the
 * previous day between midnight and 05:00 in Pakistan.
 */
export const loadFleet = cache(async (user: CurrentUser) => {
  const db = dbFor(user);
  const [allVehicles, allDevices, allRecords, allTickets, moves, staff, evidence] = await Promise.all([
    db.vehicle.findMany(),
    db.device.findMany().then((rows) => rows.map(toDsDevice)),
    db.serviceRecord.findMany({
      select: {
        id: true,
        code: true,
        type: true,
        vid: true,
        plate: true,
        date: true,
        time: true,
        status: true,
        techName: true,
        device: true,
        newDevice: true,
        removeTo: true,
        tampering: true,
        links: true,
        locked: true,
        archived: true,
        voided: true,
        invoiceId: true,
        billing: true,
        extra: true,
        updatedAt: true,
        updatedById: true,
        createdById: true,
        archivedReason: true,
        location: true,
        notes: true,
        hwCheck: true,
        checks: true,
        src: true,
        needsVerify: true,
        chatText: true,
        deviceModel: true,
        po: true,
      },
    }),
    // Tampering cases only: Zoho tickets of the other kinds belong to their own modules (see openZohoTickets).
    db.ticket.findMany({ where: { category: "Tampering" } }),
    db.deviceMove.findMany({ select: { serial: true, at: true } }),
    db.staffName.findMany({ select: { key: true, name: true } }),
    db.attachment.groupBy({ by: ["entityId"], where: { entityType: "RECORD" }, _count: { _all: true } }),
  ]);

  // Another customer's vehicles (Wall's, Magnum) are not part of this client's portal at all.
  // The fleet box: looking at one fleet leaves the others' vehicles out the same way (stock devices stay).
  const outside = (v: (typeof allVehicles)[number]) =>
    isOtherCustomer(user.client.key, v.transporter) ||
    (user.viewFleets.length > 0 && !user.viewFleets.includes(v.fleet || NO_FLEET));
  const foreign = new Set(allVehicles.filter(outside).map((v) => v.code));
  const vehicles = allVehicles.filter((v) => !foreign.has(v.code));
  const records = allRecords.filter((r) => !r.vid || !foreign.has(r.vid));
  const tickets = allTickets.filter((t) => !t.vid || !foreign.has(t.vid));
  // A customer does not see Core9's own stock or repair list.
  const devices = allDevices.filter((dv) => !(dv.vid && foreign.has(dv.vid)) && !(!user.core9 && hiddenFromViewer(dv)));

  const codeById = new Map(records.map((r) => [r.id, r.code]));
  const evidenceByRecord = new Map<string, number>();
  for (const e of evidence) {
    const code = codeById.get(e.entityId);
    if (code) evidenceByRecord.set(code, e._count._all);
  }

  const today = todayIn(user.client.timeZone);
  const d = derive(
    buildDeriveInput({
      vehicles,
      devices,
      records,
      tickets,
      moves,
      evidenceByRecord,
      staffNames: Object.fromEntries(staff.map((s) => [s.key, s.name])),
      today,
      withBilling: isAdminRole(user.role),
    }),
  );

  // Extra record fields pages show (derive only carries what it needs).
  const recordExtra = new Map(records.map((r) => [r.code, r]));

  // Transporter scope (old portal: S.scope / inTF): a person limited to some transporters sees only their vehicles,
  // and records/cases/devices of those vehicles.
  const scope = user.transporters;
  const vOk = (vid: string | null | undefined) => {
    if (!scope.length) return true;
    const v = vid ? d.vmap[vid] : undefined;
    return !!v && inScope(v.transporter, scope);
  };
  const fVehicles = d.vehicles.filter((v) => v.inFleet && inScope(v.transporter, scope));
  const fRecords = d.live.filter((r) => vOk(r.vid));
  const fCases = fieldHidden(user, "tamper") ? [] : d.cases.filter((c) => vOk(c.vid));
  const fDevices = d.devices.filter((dv) => !scope.length || (dv.vid && vOk(dv.vid)));

  return { ...d, today, scope, vOk, fVehicles, fRecords, fCases, fDevices, recordExtra };
});

export type Fleet = Awaited<ReturnType<typeof loadFleet>>;
export type { DerivedRecord, DerivedVehicle, TamperCase };
