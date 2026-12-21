import { compactVehicleNo } from "@/modules/installations/installations.schema";
import { getDb } from "./db";
import { queuedInstallations } from "./outbox";

/**
 * The check the server makes (one Device ID, SIM and IMEI on one vehicle at a time), done on the phone against what
 * the phone knows: the installations saved here that are still waiting to be sent, and this technician's own records
 * from the last sync. It runs when a save is going to wait on the phone (no signal), so the technician hears about a
 * repeated device at once instead of hours later when the server refuses it. Records other technicians saved since
 * the last sync are not on the phone: the server still checks those.
 */

export type LocalClash = {
  field: "deviceId" | "simNo" | "imei";
  message: string;
  /** The other record is for the same vehicle: this is very likely the same job saved twice. */
  sameVehicle: boolean;
};

type Known = {
  id: string | null;
  kind: string;
  vehicleNo: string;
  deviceId: string;
  simNo: string;
  imei: string;
  /** Larger is later. */
  order: number;
  waiting: boolean;
  when: string;
};

const NAMES = { deviceId: "Device", simNo: "SIM", imei: "IMEI" } as const;
const norm = (v: string) => v.trim().toLowerCase();

async function knownRecords(): Promise<Known[]> {
  const db = await getDb();
  if (!db) return [];
  const out: Known[] = [];
  // This technician's records from the server (and the phone's copies of records not sent yet).
  const rows = await db.all<{ id: string; data: string; detail: string | null }>(
    `SELECT i.id, i.data, d.data AS detail FROM installations i LEFT JOIN installation_details d ON d.id = i.id AND d.deleted = 0
     WHERE i.deleted = 0`,
  );
  for (const r of rows) {
    try {
      const i = JSON.parse(r.data) as { kind?: string; vehicleNo?: string; deviceId?: string; createdAt?: string; installDate?: string };
      const d = r.detail ? (JSON.parse(r.detail) as { simNo?: string | null; imei?: string | null }) : {};
      out.push({
        id: r.id,
        kind: i.kind ?? "INSTALLATION",
        vehicleNo: i.vehicleNo ?? "",
        deviceId: i.deviceId ?? "",
        simNo: d.simNo ?? "",
        imei: d.imei ?? "",
        order: Date.parse(i.createdAt ?? "") || 0,
        waiting: false,
        when: i.installDate ?? "",
      });
    } catch {
      /* a damaged row is skipped */
    }
  }
  // The saves waiting to be sent come last (they are the newest), in the order they were made.
  const queued = await queuedInstallations();
  queued.forEach((q, n) =>
    out.push({
      id: q.localId ?? q.path.split("/")[3] ?? null,
      kind: q.kind,
      vehicleNo: q.vehicleNo,
      deviceId: q.deviceId,
      simNo: q.simNo,
      imei: q.imei,
      order: Number.MAX_SAFE_INTEGER - queued.length + n,
      waiting: true,
      when: q.installDate,
    }),
  );
  return out;
}

/** The first Device ID, SIM or IMEI of `input` that another record on the phone still holds, or null. */
export async function findLocalClash(
  input: { kind: string; vehicleNo: string; deviceId: string; simNo: string; imei?: string },
  /** The record being saved (a held record being finished or changed), which may hold its own values. */
  exceptId?: string | null,
): Promise<LocalClash | null> {
  // An uninstallation, removal or tampering names a device that is already installed: no check, as on the server.
  if (input.kind !== "INSTALLATION") return null;
  let records: Known[];
  try {
    records = (await knownRecords()).filter((r) => !exceptId || r.id !== exceptId);
  } catch {
    return null;
  }
  for (const field of ["deviceId", "simNo", "imei"] as const) {
    const value = norm(input[field] ?? "");
    if (!value) continue;
    const holder = records
      .filter((r) => r.kind === "INSTALLATION" && norm(r[field]) === value)
      .sort((a, b) => b.order - a.order)[0];
    if (!holder) continue;
    // Taken off again later (an uninstallation or removal of that device or value): it is free.
    const freed = records.some(
      (r) =>
        (r.kind === "UNINSTALLATION" || r.kind === "REMOVAL") &&
        r.order > holder.order &&
        (norm(r.deviceId) === norm(holder.deviceId) || norm(r[field]) === value),
    );
    if (freed) continue;
    const same = compactVehicleNo(holder.vehicleNo) !== "" && compactVehicleNo(holder.vehicleNo) === compactVehicleNo(input.vehicleNo);
    const what = `${NAMES[field]} ${input[field]!.trim()}`;
    const where = holder.waiting ? "saved on this phone, waiting to be sent" : `recorded${holder.when ? ` ${holder.when}` : ""}`;
    const message = same
      ? `You already saved ${holder.vehicleNo} with ${what} (${where}).`
      : `${what} is already on vehicle ${holder.vehicleNo || "(no vehicle no.)"} (${where}).`;
    return { field, message, sameVehicle: same };
  }
  return null;
}
