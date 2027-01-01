/**
 * The register against Hetu's own device list: is each vehicle's device really bound to that vehicle, and is a device in
 * stock really on none? Pure (no database, no network), so it is unit-tested. It only reports; nothing is changed.
 */
import type { HetuDevice } from "@/modules/nd/nd.hetu";

export type SeenDevice = HetuDevice & { account: string };
export type RegisterVehicle = { client: string; code: string; plate: string; fleet: string | null; installedOn: string; serials: string[] };
export type RegisterDevice = { client: string; serial: string; stage: string; vid: string | null; owner: string | null };

/**
 * SAME: Hetu has this device on this vehicle. OTHER_PLATE: it has the device on another one. OTHER_DEVICE: it has another
 * device on this vehicle. NO_PLATE: the device is on no vehicle. NO_DEVICE: no device in the register and none in Hetu.
 * NOT_IN_HETU: Hetu knows neither the device nor the vehicle.
 */
export type VehicleVerdict = "SAME" | "OTHER_PLATE" | "OTHER_DEVICE" | "NO_PLATE" | "NO_DEVICE" | "NOT_IN_HETU";

export const letters = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, "");
/** Hetu fills some numbers up with zeros in front. */
export const serialKey = (s: string) => letters(s).replace(/^0+(?=.)/, "");

/** Several accounts can hold one device: the entry that was online last counts. */
function newest(list: SeenDevice[], key: (d: SeenDevice) => string) {
  const out = new Map<string, SeenDevice>();
  const seen = (d: SeenDevice) => d.lastAt ?? "";
  for (const d of list) {
    const k = key(d);
    const had = out.get(k);
    if (k && (!had || seen(d) > seen(had) || (seen(d) === seen(had) && !had.plate && !!d.plate))) out.set(k, d);
  }
  return out;
}

/** Marks the DriveSense entries that Hetu confirms: this device, on this vehicle. */
export function markBound<T extends { plate: string; device: string }>(rows: T[], seen: SeenDevice[]): (T & { bound?: boolean })[] {
  const bySerial = newest(seen, (d) => serialKey(d.serial));
  return rows.map((r) => {
    const plate = letters(bySerial.get(serialKey(r.device))?.plate ?? "");
    return plate && plate === letters(r.plate) ? { ...r, bound: true } : r;
  });
}

export function compareWithHetu(vehicles: RegisterVehicle[], devices: RegisterDevice[], seen: SeenDevice[]) {
  const bySerial = newest(seen, (d) => serialKey(d.serial));
  const byPlate = newest([...bySerial.values()], (d) => letters(d.plate));
  const at = new Map<string, string[]>();
  for (const v of vehicles) for (const k of new Set([v.code, letters(v.plate)])) at.set(k, [...(at.get(k) ?? []), v.client]);

  const cars = vehicles.map((v) => {
    const mine = v.serials.map((s) => bySerial.get(serialKey(s))).filter((d): d is SeenDevice => !!d);
    const same = mine.find((d) => [v.code, letters(v.plate)].includes(letters(d.plate)));
    const elsewhere = mine.find((d) => d.plate);
    const onPlate = byPlate.get(v.code) ?? byPlate.get(letters(v.plate));
    const d = same ?? elsewhere ?? onPlate ?? mine[0];
    let verdict: VehicleVerdict = v.serials.length ? "NOT_IN_HETU" : "NO_DEVICE";
    if (same) verdict = "SAME";
    else if (elsewhere) verdict = "OTHER_PLATE";
    else if (onPlate) verdict = "OTHER_DEVICE";
    else if (mine.length) verdict = "NO_PLATE";
    return {
      ...v,
      verdict,
      hetu: d ? { account: d.account, serial: d.serial, plate: d.plate, lastAt: d.lastAt, online: d.online } : null,
      /** The clients whose register has the vehicle that Hetu names instead. */
      otherAt: verdict === "OTHER_PLATE" && d ? (at.get(letters(d.plate)) ?? []) : [],
      /** The device Hetu has on this vehicle, when that is another one. */
      onPlate: onPlate && !same ? { serial: onPlate.serial, lastAt: onPlate.lastAt, online: onPlate.online } : null,
    };
  });

  // Devices that are on no vehicle in the register, but on one in Hetu.
  const loose = devices.flatMap((d) => {
    const hetu = d.stage === "Installed" ? undefined : bySerial.get(serialKey(d.serial));
    return hetu?.plate ? [{ ...d, hetu, registeredAt: at.get(letters(hetu.plate)) ?? [] }] : [];
  });
  const known = new Set(vehicles.flatMap((v) => v.serials.map(serialKey)));
  const missing = [...bySerial.values()].filter((d) => d.plate && !at.has(letters(d.plate)) && !known.has(serialKey(d.serial)));

  const clients: Record<string, Record<string, number>> = {};
  for (const c of cars) {
    const n = (clients[c.client] ??= { vehicles: 0 });
    n.vehicles++;
    n[c.verdict] = (n[c.verdict] ?? 0) + 1;
  }
  return { clients, vehicles: cars.filter((c) => c.verdict !== "SAME"), loose, missing };
}
