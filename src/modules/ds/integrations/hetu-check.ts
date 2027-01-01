import "server-only";
import { systemDb } from "@/lib/ds/db";
import { NOT_REMOVED } from "@/modules/ds/vehicles/vehicles.rules";
import { hetuNow } from "@/modules/nd/nd.drivesense";
import { clientHetu } from "./hetu-clients";
import { compareWithHetu, type SeenDevice } from "./hetu-compare";
import { syncHetu } from "./hetu-sync";
import type { JobsClient } from "./jobtracker";

/**
 * Checks the vehicles and devices of every client against the device lists of all Hetu accounts, and tells what the
 * vehicle sync would change. Reads only, here and at Hetu, and uses no SIM data: the list is what Hetu has saved. An
 * account that does not answer is named in `failed`.
 */
export async function checkWithHetu(client: JobsClient) {
  const accounts = [
    { key: "ul", hetu: () => clientHetu("ul") },
    { key: "mg", hetu: () => clientHetu("mg") },
    { key: "ne", hetu: () => clientHetu("ne") },
    { key: "nd", hetu: hetuNow },
  ];
  const failed: string[] = [];
  const read: Record<string, number> = {};
  const seen: SeenDevice[] = [];
  await Promise.all(
    accounts.map(async ({ key, hetu }) => {
      try {
        const list = await hetu()?.devices();
        if (!list) throw new Error("not connected");
        if (!list.length) throw new Error("returned no devices");
        read[key] = list.length;
        for (const d of list) seen.push({ ...d, account: key });
      } catch (err) {
        failed.push(`${key}: ${err instanceof Error ? err.message : err}`);
      }
    }),
  );

  const db = systemDb("Check of all clients against Hetu (reads only)");
  const { companyId } = client;
  const customers = await db.customer.findMany({ where: { companyId, legacyId: { not: null }, deletedAt: null }, select: { id: true, legacyId: true } });
  const keyOf = new Map(customers.map((c) => [c.id, c.legacyId!]));
  const ours = { companyId, customerId: { in: [...keyOf.keys()] } };
  const [vehicles, devices] = await Promise.all([
    db.vehicle.findMany({
      where: { ...ours, ...NOT_REMOVED, AND: [...NOT_REMOVED.AND, { OR: [{ inRegister: true }, { created: true }] }] },
      select: { customerId: true, code: true, plate: true, fleet: true, installDate: true },
    }),
    db.device.findMany({ where: { ...ours, archived: false, deletedAt: null }, select: { customerId: true, deviceId: true, stage: true, vid: true, ownership: true } }),
  ]);
  const on = new Map<string, string[]>();
  for (const d of devices) {
    if (d.stage !== "Installed" || !d.vid) continue;
    const k = `${d.customerId}|${d.vid}`;
    on.set(k, [...(on.get(k) ?? []), d.deviceId]);
  }
  const result = compareWithHetu(
    vehicles.map((v) => ({
      client: keyOf.get(v.customerId)!,
      code: v.code,
      plate: v.plate,
      fleet: v.fleet,
      installedOn: v.installDate?.toISOString().slice(0, 10) ?? "",
      serials: on.get(`${v.customerId}|${v.code}`) ?? [],
    })),
    devices.map((d) => ({ client: keyOf.get(d.customerId!)!, serial: d.deviceId, stage: d.stage ?? "", vid: d.vid, owner: d.ownership })),
    seen,
  );
  return { at: new Date().toISOString(), read, failed, ...result, sync: await syncHetu(client, true) };
}
