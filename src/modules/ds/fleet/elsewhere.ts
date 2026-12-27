import "server-only";
import type { ClientRef, CurrentUser } from "@/lib/ds/auth";
import { systemDb } from "@/lib/ds/db";

/**
 * A link to a vehicle or device that is not in the open client: which other client of this person holds it.
 * Core9 staff only (they may open every client and fleet), so a client's own user learns nothing about other clients.
 */
export async function otherClientWith(
  user: CurrentUser,
  kind: "vehicle" | "device",
  key: string,
): Promise<ClientRef | null> {
  if (!user.core9 || !key || user.client.ids) return null;
  const others = user.clients.filter((c) => c.id !== user.client.id).map((c) => c.id);
  if (!others.length) return null;
  const db = systemDb("find-other-client", user.id);
  const where = { customerId: { in: others }, deletedAt: null };
  const row =
    kind === "vehicle"
      ? await db.vehicle.findFirst({ where: { ...where, code: key }, select: { customerId: true } })
      : await db.device.findFirst({ where: { ...where, deviceId: key }, select: { customerId: true } });
  return user.clients.find((c) => c.id === row?.customerId) ?? null;
}
