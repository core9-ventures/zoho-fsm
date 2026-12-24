import type { Device } from "@prisma/client";

/**
 * ds-job's Device rows live in FSM's Device table (one device register for both). Three columns have FSM names:
 *
 *   ds-job   FSM
 *   serial   deviceId
 *   type     deviceType
 *   sim      simNo
 *
 * Everything else (stage, vid, model, ownership, store, hw ...) kept its ds-job name. FSM requires imei, simNo and
 * deviceType: write "" when ds-job has none. Use these helpers instead of renaming by hand.
 */
export const DEVICE_FIELD = { serial: "deviceId", type: "deviceType", sim: "simNo" } as const;

/** An FSM Device row in ds-job's shape (adds serial/type/sim; keeps every other column). */
export function toDsDevice<T extends Pick<Device, "deviceId" | "deviceType" | "simNo">>(
  d: T,
): T & { serial: string; type: string; sim: string | null } {
  return { ...d, serial: d.deviceId, type: d.deviceType, sim: d.simNo || null };
}

/** A ds-job style device write ({ serial, type, sim, ... }) in FSM's column names. */
export function fromDsDevice<T extends { serial?: string; type?: string; sim?: string | null }>(
  d: T,
): Omit<T, "serial" | "type" | "sim"> & { deviceId?: string; deviceType?: string; simNo?: string } {
  const { serial, type, sim, ...rest } = d;
  return {
    ...rest,
    ...(serial !== undefined ? { deviceId: serial } : {}),
    ...(type !== undefined ? { deviceType: type } : {}),
    ...(sim !== undefined ? { simNo: sim ?? "" } : {}),
  };
}

/**
 * FSM's own device status (FREE / USED / FAULTY) from a ds-job stage, so FSM screens agree with /ds: Installed = USED;
 * Removed, Awaiting/Under repair, Scrap and the like = FAULTY; Available, Allocated, Repaired = FREE. The ds db layer
 * applies it on every Device write that sets a stage; the ds-job import uses it too.
 */
export function statusFromStage(stage: string | null | undefined): "FREE" | "USED" | "FAULTY" {
  const s = (stage ?? "").trim().toLowerCase();
  if (!s) return "FREE";
  if (s.includes("install") && !s.includes("uninstall")) return "USED";
  if (s === "repaired") return "FREE";
  if (/repair|remov|fault|damag|scrap|defect|dead|lost/.test(s)) return "FAULTY";
  return "FREE";
}
