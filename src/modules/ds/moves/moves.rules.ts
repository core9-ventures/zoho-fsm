import { z } from "zod";
import { plateId } from "@/modules/ds/vehicles/vehicles.rules";

/**
 * Moving vehicles to another fleet or another client: the pure part, so it is unit-tested. What a move leaves on the
 * vehicle (`extra`): `movedFrom`, the clients it was taken out of, and `fleetMoved`, its fleet was chosen here. The
 * DriveSense imports read both, so the next import does not put the vehicle back.
 */
export const MAX_MOVE = 2000;

export const moveSchema = z.object({
  ids: z.array(z.string().min(1).max(40)).min(1, "Tick at least one vehicle.").max(MAX_MOVE),
  toClientId: z.string().min(1).max(60),
  /** Empty: every vehicle keeps the fleet name it has. */
  fleet: z.string().trim().max(60, "At most 60 letters.").default(""),
  reason: z.string().trim().max(500).default(""),
});
export type MoveInput = z.infer<typeof moveSchema>;

type Extra = Record<string, unknown>;
const extraOf = (v: unknown): Extra => (v && typeof v === "object" && !Array.isArray(v) ? (v as Extra) : {});
export function movedFrom(extra: unknown): string[] {
  const list = extraOf(extra).movedFrom;
  return Array.isArray(list) ? list.filter((k): k is string => typeof k === "string") : [];
}
export const fleetMoved = (extra: unknown) => extraOf(extra).fleetMoved === true;

/** `extra` after a move. Back at a client it once left, the vehicle belongs there again. An undo leaves no trace. */
export function extraAfter(extra: unknown, m: { from: string; to: string; fleetChanged: boolean; undo?: boolean }): Extra {
  const out = { ...extraOf(extra) };
  const left = new Set(movedFrom(extra));
  if (m.from !== m.to && !m.undo) left.add(m.from);
  left.delete(m.to);
  if (left.size) out.movedFrom = [...left];
  else delete out.movedFrom;
  if (m.fleetChanged) out.fleetMoved = !m.undo;
  if (!out.fleetMoved) delete out.fleetMoved;
  return out;
}

/**
 * For the imports: the client a plate belongs to now, when it was moved out of the client its DriveSense group says.
 * Gives null when nobody moved it.
 */
export function movedTo(vehicles: { code: string; plate: string; client: string; extra: unknown }[]) {
  const now = new Map<string, string>();
  for (const v of vehicles) for (const from of movedFrom(v.extra)) for (const id of [v.code, plateId(v.plate)]) now.set(`${from}|${id}`, v.client);
  return (client: string, plate: string): string | null => now.get(`${client}|${plateId(plate)}`) ?? null;
}