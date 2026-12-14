/**
 * One-time: links the devices to the vehicle assets they are installed on, for installations recorded before "devices in
 * Assets". Run `npm run assets:backfill -- --apply` first, so the vehicles are assets. Runs as the database OWNER
 * (DIRECT_DATABASE_URL), for every company.
 *   npm run devices:backfill            shows what it would change (changes nothing)
 *   npm run devices:backfill -- --apply does it
 *
 * Per device (Device ID compared without capital letters), from the finished installation / uninstallation records: the
 * latest one decides. Installation = status Installed, linked to that record and to the vehicle's asset (when the vehicle
 * is an asset of the record's customer). Uninstallation = back in stock, no vehicle. A device the office marked faulty
 * stays faulty. A device that was never in the stock list gets a row, so Assets lists it. Safe to run again.
 */
import "dotenv/config";
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient({ datasourceUrl: process.env.DIRECT_DATABASE_URL });
const apply = process.argv.includes("--apply");
const compact = (v: string) => v.replace(/[^a-z0-9]/gi, "").toUpperCase();

async function main() {
  const records = await prisma.installation.findMany({
    where: { status: "COMPLETED", deletedAt: null, kind: { in: ["INSTALLATION", "UNINSTALLATION"] } },
    orderBy: [{ installDate: "asc" }, { createdAt: "asc" }],
  });
  const assets = await prisma.asset.findMany({ where: { deletedAt: null }, select: { id: true, companyId: true, customerId: true, name: true } });
  const assetOf = new Map(assets.map((a) => [`${a.companyId}|${a.customerId}|${compact(a.name)}`, a.id]));
  const devices = await prisma.device.findMany({ where: { deletedAt: null } });
  const deviceOf = new Map(devices.map((d) => [`${d.companyId}|${d.deviceId.trim().toLowerCase()}`, d]));

  // Oldest first, so the last one kept per device is the latest; the last installation gives a new device its values.
  const latest = new Map<string, (typeof records)[number]>();
  const lastInstall = new Map<string, (typeof records)[number]>();
  for (const r of records) {
    const id = r.deviceId.trim().toLowerCase();
    if (!id) continue;
    const key = `${r.companyId}|${id}`;
    latest.set(key, r);
    if (r.kind === "INSTALLATION") lastInstall.set(key, r);
  }

  let linked = 0;
  let toStock = 0;
  let created = 0;
  let noAsset = 0;
  let same = 0;
  for (const [key, last] of latest) {
    const have = deviceOf.get(key);
    const installed = last.kind === "INSTALLATION";
    const assetId = installed && last.customerId ? (assetOf.get(`${last.companyId}|${last.customerId}|${compact(last.vehicleNo)}`) ?? null) : null;
    if (installed && !assetId) noAsset++;
    const status = have?.status === "FAULTY" ? "FAULTY" : installed ? "USED" : "FREE";
    const data = { status, installationId: installed ? last.id : null, assetId };
    if (have) {
      if (have.status === data.status && have.installationId === data.installationId && have.assetId === data.assetId) {
        same++;
        continue;
      }
      if (installed) linked++;
      else toStock++;
      if (apply) await prisma.device.update({ where: { id: have.id }, data });
    } else {
      const from = lastInstall.get(key) ?? last;
      created++;
      if (installed) linked++;
      else toStock++;
      if (apply) {
        await prisma.device.create({
          data: {
            companyId: last.companyId,
            deviceId: last.deviceId.trim(),
            simNo: from.simNo ?? "",
            deviceType: from.deviceType,
            imei: from.imei ?? "",
            ...data,
          },
        });
      }
    }
  }
  console.log(
    `${apply ? "Updated" : "Would update"} devices: ${linked} installed on a vehicle, ${toStock} back in stock, ` +
      `${created} new device rows, ${same} already correct. ${noAsset} installed devices have no vehicle asset yet ` +
      `(customer missing, or run assets:backfill first).${apply ? "" : " Run again with --apply to do it."}`,
  );
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
