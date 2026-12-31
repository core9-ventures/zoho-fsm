import "server-only";
import { systemDb } from "@/lib/db";
import { LIVE_FUNCTIONS, type LiveFunctionKey, liveFunction } from "@/lib/live-functions";
import { requireOwner, type Actor } from "./connections.service";

/** Settings, Live functions: what runs and what is paused. For the whole app, so the same people as for the connections. */
export const liveFunctionsService = {
  async list(actor: Actor) {
    await requireOwner(actor);
    const paused = new Map((await systemDb("paused functions").pausedFunction.findMany()).map((p) => [p.key, p]));
    return LIVE_FUNCTIONS.map((f) => {
      const p = paused.get(f.key);
      return { ...f, paused: p ? { by: p.changedBy, at: p.changedAt.toISOString() } : null };
    });
  },

  async set(actor: Actor, key: LiveFunctionKey, pause: boolean): Promise<void> {
    await requireOwner(actor);
    const db = systemDb("paused functions", actor.id);
    if (pause) await db.pausedFunction.upsert({ where: { key }, create: { key, changedBy: actor.fullName }, update: {} });
    else await db.pausedFunction.deleteMany({ where: { key } });
    await db.auditLog.create({
      data: { companyId: actor.companyId, entityType: "LiveFunction", entityId: key, action: "UPDATE", label: liveFunction(key)!.name, reason: pause ? "Paused" : "Played", userId: actor.id, byName: actor.fullName },
    });
  },
};
