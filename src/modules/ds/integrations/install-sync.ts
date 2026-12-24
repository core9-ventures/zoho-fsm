/**
 * An installation record is the proof a vehicle was fitted. When it names a plate the fleet does not have (Job Tracker
 * rows, Zoho tickets), the vehicle and the device are missing from Fleet, Devices and every counter. This plans the
 * rows to add: the vehicle (active, with the region of the city where it was fitted) and the device (installed on it,
 * owned by Core9 when the record says so). Pure, so it is unit-tested; the importer and scripts/backfill-installs.ts
 * run the plan.
 */
import { CITY_REGION } from "@/modules/ds/fleet/derive";

export type InstallRecord = {
  code: string;
  vid: string | null;
  plate: string | null;
  device: string | null;
  date: string | null;
  location: string | null;
  notes: string | null;
  deviceOwner?: string | null;
};

export type VehiclePlan = {
  code: string;
  plate: string;
  region: string | null;
  city: string | null;
  installDate: string | null;
  fromRecord: string;
};
export type DevicePlan = {
  serial: string;
  vid: string;
  ownership: string;
  installedOn: string | null;
  fromRecord: string;
};

/** "Core9 device" in the technician's comment, or the owner chosen on the form. */
export function ownerOf(r: Pick<InstallRecord, "notes" | "deviceOwner">, own = "Unilever-owned") {
  if (r.deviceOwner) return r.deviceOwner;
  return /core\s*-?9/i.test(r.notes ?? "") ? "Core9-owned" : own;
}

export function planInstallBackfill(
  /** Submitted New Installation / Reinstallation records, any order. */
  records: InstallRecord[],
  vehicleCodes: ReadonlySet<string>,
  /** Registered devices: serial → what the register says now. */
  registered: ReadonlyMap<string, { ownership: string | null; stage: string | null; vid: string | null }>,
  /** How this client's own devices are marked (lib/clients.ts). */
  own?: string,
) {
  const vehicles: VehiclePlan[] = [];
  const devices: DevicePlan[] = [];
  /** A registered device the record says is someone else's (e.g. "Core9 device used"): the register is corrected. */
  const ownerFixes: { serial: string; ownership: string; fromRecord: string }[] = [];
  /** A registered device still in stock that the record fitted: it moves to Installed on the new vehicle. */
  const installs: { serial: string; vid: string; fromRecord: string }[] = [];
  const seenV = new Set<string>();
  const seenD = new Set<string>();
  // newest first, so the vehicle takes its details from the latest fitting and the device is linked to its latest vehicle
  const rs = [...records].sort((a, b) => (b.date ?? "").localeCompare(a.date ?? ""));
  for (const r of rs) {
    if (!r.vid || vehicleCodes.has(r.vid) || seenV.has(r.vid)) continue;
    seenV.add(r.vid);
    const city = r.location && CITY_REGION[r.location] ? r.location : null;
    vehicles.push({
      code: r.vid,
      plate: (r.plate || r.vid).toUpperCase(),
      region: city ? CITY_REGION[city] : null,
      city,
      installDate: r.date,
      fromRecord: r.code,
    });
    const on = r.device ? registered.get(r.device) : undefined;
    if (r.device && on && !seenD.has(r.device)) {
      seenD.add(r.device);
      const said = r.deviceOwner || (/core\s*-?9/i.test(r.notes ?? "") ? "Core9-owned" : "");
      if (said && on.ownership !== said) ownerFixes.push({ serial: r.device, ownership: said, fromRecord: r.code });
      if (!on.vid && ["Available", "Allocated", "Repaired"].includes(on.stage ?? ""))
        installs.push({ serial: r.device, vid: r.vid, fromRecord: r.code });
    }
    if (r.device && !on && !seenD.has(r.device)) {
      seenD.add(r.device);
      devices.push({
        serial: r.device,
        vid: r.vid,
        ownership: ownerOf(r, own),
        installedOn: r.date,
        fromRecord: r.code,
      });
    }
  }
  return { vehicles, devices, ownerFixes, installs };
}
