import { route } from "@/lib/ds/api";
import { fieldHidden } from "@/lib/ds/permissions";

/**
 * GET /api/v1/ds/search?q=jw3363 — the header search box: vehicles by plate and devices by serial number, limited to the
 * transporters the person may see. Two or more characters; at most 6 of each.
 */
export const GET = route({ rateLimitPerMinute: 120 }, async ({ user, db, req }) => {
  const raw = (req.nextUrl.searchParams.get("q") ?? "").trim().slice(0, 40);
  const key = raw.toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (key.length < 2) return { vehicles: [], devices: [] };
  const scope = user.transporters.length ? { transporter: { in: user.transporters } } : {};

  const vehicles = await db.vehicle.findMany({
    where: {
      archived: false,
      ...scope,
      OR: [{ code: { contains: key } }, { plate: { contains: raw, mode: "insensitive" } }],
    },
    select: { code: true, plate: true, transporter: true, fleet: true },
    orderBy: { plate: "asc" },
    take: 6,
  });
  const devices = fieldHidden(user, "device")
    ? []
    : await db.device.findMany({
        where: { deviceId: { contains: raw, mode: "insensitive" } },
        select: { deviceId: true, stage: true, vid: true },
        orderBy: { deviceId: "asc" },
        take: 30,
      });
  // A device fitted to a vehicle follows that vehicle's transporter limit; a device in store is open to everyone.
  const byCode = new Map(
    (
      await db.vehicle.findMany({
        where: { code: { in: [...new Set(devices.map((d) => d.vid).filter((v): v is string => !!v))] } },
        select: { code: true, plate: true, transporter: true },
      })
    ).map((v) => [v.code, v]),
  );
  const allowed = devices
    .filter((d) => {
      if (!user.transporters.length || !d.vid) return true;
      return user.transporters.includes(byCode.get(d.vid)?.transporter ?? "(none)");
    })
    .slice(0, 6);
  return {
    vehicles: vehicles.map((v) => ({
      id: v.code,
      plate: v.plate,
      sub: [v.transporter, v.fleet].filter(Boolean).join(" · "),
    })),
    devices: allowed.map((d) => ({
      serial: d.deviceId,
      sub: [d.stage, d.vid ? byCode.get(d.vid)?.plate : ""].filter(Boolean).join(" · "),
    })),
  };
});
