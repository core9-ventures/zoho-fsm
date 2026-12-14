/**
 * One-time: puts the vehicles of the installations recorded before "installations show in Assets" into Assets.
 * Runs as the database OWNER (DIRECT_DATABASE_URL), for every company.
 *   npm run assets:backfill            shows what it would add (changes nothing)
 *   npm run assets:backfill -- --apply adds them
 *
 * Per customer and vehicle (number compared without spaces, dashes and case), from the finished records
 * (not on hold, tampering ignored): the latest record decides the status (installation = Active, uninstallation =
 * Retired). A vehicle that already has an asset is left alone, so it is safe to run again.
 */
import "dotenv/config";
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient({ datasourceUrl: process.env.DIRECT_DATABASE_URL });
const apply = process.argv.includes("--apply");
const compact = (v: string) => v.replace(/[^a-z0-9]/gi, "").toUpperCase();

async function main() {
  const records = await prisma.installation.findMany({
    where: { status: "COMPLETED", deletedAt: null, customerId: { not: null }, kind: { in: ["INSTALLATION", "UNINSTALLATION"] } },
    orderBy: [{ installDate: "asc" }, { createdAt: "asc" }],
  });
  const assets = await prisma.asset.findMany({ where: { deletedAt: null }, select: { companyId: true, customerId: true, name: true } });
  const has = new Set(assets.map((a) => `${a.companyId}|${a.customerId}|${compact(a.name)}`));

  // Oldest first, so the last one written per vehicle is the latest.
  const latest = new Map<string, (typeof records)[number]>();
  const lastInstall = new Map<string, (typeof records)[number]>();
  for (const r of records) {
    const key = `${r.companyId}|${r.customerId}|${compact(r.vehicleNo)}`;
    if (!compact(r.vehicleNo)) continue;
    latest.set(key, r);
    if (r.kind === "INSTALLATION") lastInstall.set(key, r);
  }

  let added = 0;
  let retired = 0;
  let skipped = 0;
  for (const [key, last] of latest) {
    if (has.has(key)) {
      skipped++;
      continue;
    }
    const base = lastInstall.get(key) ?? last;
    const status = last.kind === "UNINSTALLATION" ? "RETIRED" : "ACTIVE";
    if (status === "RETIRED") retired++;
    added++;
    if (apply) {
      await prisma.asset.create({
        data: {
          companyId: last.companyId,
          customerId: last.customerId!,
          name: base.vehicleNo.toUpperCase(),
          category: base.deviceType || null,
          imei: /^\d{15}$/.test(base.imei ?? "") ? base.imei : null,
          installDate: base.installDate,
          status,
        },
      });
    }
  }
  console.log(
    `${apply ? "Added" : "Would add"} ${added} vehicles to Assets (${added - retired} active, ${retired} retired). ` +
      `${skipped} already have an asset.${apply ? "" : " Run again with --apply to add them."}`,
  );
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
