import type { PrismaClient } from "@prisma/client";

/**
 * Removes what saving test installations left behind besides the records themselves: the vehicle assets and the device
 * rows made from them. Call it before deleting the installation records (their vehicle numbers and Device IDs are read
 * from them). Only the vehicles and devices named by these records are touched.
 */
export async function removeInstallationLeftovers(owner: PrismaClient, installationIds: string[]) {
  if (installationIds.length === 0) return;
  const rows = await owner.installation.findMany({
    where: { id: { in: installationIds } },
    select: { companyId: true, vehicleNo: true, deviceId: true },
  });
  const names = [...new Set(rows.map((r) => r.vehicleNo.trim()).filter(Boolean))];
  const devices = [...new Set(rows.map((r) => r.deviceId.trim()).filter(Boolean))];
  await owner.asset.deleteMany({
    where: { OR: names.map((n) => ({ name: { equals: n, mode: "insensitive" as const } })), serialNo: null },
  });
  await owner.device.deleteMany({ where: { installationId: { in: installationIds } } });
  // Device rows made by saving these records (the test Device IDs name nothing real).
  await owner.device.deleteMany({
    where: { OR: devices.map((d) => ({ deviceId: { equals: d, mode: "insensitive" as const } })) },
  });
}
