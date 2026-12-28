/**
 * A device can be fitted to one vehicle only, but after merging the clients some show as installed at two clients:
 * DriveSense moved them (e.g. Nestlé → Allied) and the removal at the first client was never recorded. Pure (no
 * database, no files), so it is unit-tested; scripts/fix-device-clashes.ts reads the files and runs the plan.
 *
 * Rule: the newest entry for the device in the clients' current DriveSense "Vehicle Information" files says where it
 * is. Under a "Removed_Devices…" group, or on a vehicle neither client has, it is on neither. A device in no file
 * stays where it was installed last.
 */

export type InstalledDevice = { customerId: string; serial: string; vid: string; plate: string; installedOn: string };
export type FileEntry = {
  plate: string;
  group: string;
  device: string;
  installedOn: string;
  /** The client the entry belongs to: decides when both clients have this plate. */
  client?: string;
};

export type DeviceClash = {
  serial: string;
  /** The installation that stays; null = on none of them. */
  keep: InstalledDevice | null;
  remove: InstalledDevice[];
  /** Plain words for the device's note and the report. */
  why: string;
  /** The day it left the removed vehicles: the install date it has now. */
  movedOn: string;
};

const plateId = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, "");
const isRemovedGroup = (g: string) => /^removed_devices/i.test(g.trim());

export function planDeviceClashes(installed: InstalledDevice[], files: FileEntry[]): DeviceClash[] {
  const newest = new Map<string, FileEntry>();
  for (const f of files) {
    const was = newest.get(f.device);
    if (f.device && (!was || f.installedOn > was.installedOn)) newest.set(f.device, f);
  }
  const bySerial = new Map<string, InstalledDevice[]>();
  for (const d of installed) bySerial.set(d.serial, [...(bySerial.get(d.serial) ?? []), d]);

  const out: DeviceClash[] = [];
  for (const [serial, list] of bySerial) {
    if (new Set(list.map((d) => d.customerId)).size < 2) continue;
    const latest = [...list].sort((a, b) => b.installedOn.localeCompare(a.installedOn))[0];
    const f = newest.get(serial);
    let keep: InstalledDevice | null;
    let why: string;
    if (!f) {
      keep = latest;
      why = `In no DriveSense file; kept where it was installed last (${keep.plate}, ${keep.installedOn || "no date"})`;
    } else if (isRemovedGroup(f.group)) {
      keep = null;
      why = `DriveSense lists it under ${f.group} (${f.installedOn})`;
    } else {
      const same = list.filter((d) => plateId(d.plate) === plateId(f.plate));
      keep = same.find((d) => d.customerId === f.client) ?? same[0] ?? null;
      why = keep
        ? `DriveSense shows it on ${f.plate} since ${f.installedOn}`
        : `DriveSense shows it on ${f.plate}, which neither client has`;
    }
    out.push({
      serial,
      keep,
      remove: list.filter((d) => d !== keep),
      why,
      movedOn: (keep && f?.installedOn) || latest.installedOn,
    });
  }
  return out.sort((a, b) => a.serial.localeCompare(b.serial));
}
