import "server-only";
import { randomUUID } from "node:crypto";
import type { Prisma } from "@prisma/client";
import type { ClientRef, CurrentUser } from "@/lib/ds/auth";
import { systemDb, systemTx } from "@/lib/ds/db";
import { BadRequestError, ConflictError, ForbiddenError, NotFoundError } from "@/lib/ds/errors";
import { isTopAdmin } from "@/lib/roles";
import { plateId } from "@/modules/ds/vehicles/vehicles.rules";
import { extraAfter, type MoveInput } from "./moves.rules";
import { OLD_PICTURE } from "@/modules/ds/pictures/old-pictures.rules";

/**
 * Moves vehicles to another fleet, or to another client with their devices, visits, tickets and history. Everything
 * happens in one transaction: all of it or nothing. What was invoiced or is on a delivery note stays with the client it
 * was billed to. Vehicles the new client already has are left alone and named.
 */
type Tx = Prisma.TransactionClient;
type Item = { id: string; /** undefined: keep it. */ fleet?: string | null };
type Move = { companyId: string; from: ClientRef; to: ClientRef; items: Item[]; undo?: boolean };
type Note = { batch: string; reason: string; user: CurrentUser };
export type MoveResult = { moved: number; skipped: { plate: string; why: string }[]; visits: number; billed: number; devices: number };

const MOVED = "Moved vehicles";
const BACK = "Moved vehicles back";
const ENTITY = "VehicleMove";
const NONE = "no fleet";

/** Without a note nothing is written: the numbers are what would happen. */
async function run(tx: Tx, m: Move, note?: Note): Promise<MoveResult> {
  const { companyId, from, to } = m;
  const here = { companyId, customerId: from.id };
  const there = { companyId, customerId: to.id };
  const away = from.id !== to.id;
  const fleetOf = new Map(m.items.map((i) => [i.id, i.fleet]));
  const skipped: MoveResult["skipped"] = [];
  let rows = await tx.vehicle.findMany({
    where: { ...here, deletedAt: null, id: { in: m.items.map((i) => i.id) } },
    select: { id: true, code: true, plate: true, fleet: true, transporter: true, extra: true },
  });
  const skip = (why: string, bad: (v: (typeof rows)[number]) => boolean) => {
    for (const v of rows) if (bad(v)) skipped.push({ plate: v.plate, why });
    rows = rows.filter((v) => !bad(v));
  };
  const newFleet = (v: (typeof rows)[number]) => (fleetOf.get(v.id) === undefined ? v.fleet : (fleetOf.get(v.id) ?? null));
  if (!away) skip(`Already in this fleet`, (v) => newFleet(v) === v.fleet);

  type Visit = { id: string; code: string; vid: string | null };
  let visits: Visit[] = [];
  let tickets: Visit[] = [];
  let billed = 0;
  let devices: { id: string; deviceId: string; vid: string | null }[] = [];
  if (away) {
    const taken = await tx.vehicle.findMany({ where: there, select: { code: true, plate: true, deletedAt: true } });
    const codes = new Set(taken.map((v) => v.code));
    const plates = new Set(taken.filter((v) => !v.deletedAt).map((v) => plateId(v.plate)));
    skip(`${to.name} already has this vehicle`, (v) => codes.has(v.code) || plates.has(plateId(v.plate)));

    const vids = rows.map((v) => v.code);
    const [records, notes, own] = await Promise.all([
      tx.serviceRecord.findMany({ where: { ...here, vid: { in: vids } }, select: { id: true, code: true, vid: true, invoiceId: true } }),
      tx.deliveryNote.findMany({ where: { ...here, deletedAt: null }, select: { recordCodes: true } }),
      tx.ticket.findMany({ where: { ...here, vid: { in: vids } }, select: { id: true, code: true, vid: true } }),
    ]);
    const onNote = new Set(notes.flatMap((n) => n.recordCodes));
    visits = records.filter((r) => !r.invoiceId && !onNote.has(r.code));
    tickets = own;
    const [sameVisit, sameTicket] = await Promise.all([
      tx.serviceRecord.findMany({ where: { ...there, code: { in: visits.map((r) => r.code) } }, select: { code: true } }),
      tx.ticket.findMany({ where: { ...there, code: { in: tickets.map((t) => t.code) } }, select: { code: true } }),
    ]);
    const used = new Set([...sameVisit, ...sameTicket].map((r) => r.code));
    const stuck = new Set([...visits, ...tickets].filter((r) => used.has(r.code)).map((r) => r.vid));
    skip(`${to.name} already uses the number of one of its visits`, (v) => stuck.has(v.code));
    const going = new Set(rows.map((v) => v.code));
    visits = visits.filter((r) => going.has(r.vid!));
    tickets = tickets.filter((t) => going.has(t.vid!));
    billed = records.filter((r) => going.has(r.vid!)).length - visits.length;
    devices = await tx.device.findMany({ where: { ...here, vid: { in: [...going] } }, select: { id: true, deviceId: true, vid: true } });
  }
  const result: MoveResult = { moved: rows.length, skipped, visits: visits.length, billed, devices: devices.length };
  if (!note || !rows.length) return result;

  if (away) {
    const vid = { in: rows.map((v) => v.code) };
    // A device's own history without a vehicle (received, repaired) goes with the device.
    const story = { OR: [{ vid }, { vid: null, serial: { in: devices.map((d) => d.deviceId) } }] };
    const fixes = await tx.correction.findMany({ where: { ...here, recordCode: { in: visits.map((r) => r.code) } }, select: { id: true, code: true } });
    const moves = await tx.deviceMove.findMany({ where: { ...here, ...story }, select: { id: true, code: true } });
    // Numbers people never see: one the new client also uses gets the old client's key behind it.
    const rename = async (own: { id: string; code: string }[], used: { code: string }[], set: (id: string, code: string) => Promise<unknown>) => {
      const taken = new Set(used.map((u) => u.code));
      for (const r of own) if (taken.has(r.code)) await set(r.id, `${r.code}~${from.key}~${note.batch}`);
    };
    await rename(moves, await tx.deviceMove.findMany({ where: { ...there, code: { in: moves.map((r) => r.code) } }, select: { code: true } }), (id, code) =>
      tx.deviceMove.update({ where: { id }, data: { code } }),
    );
    await rename(fixes, await tx.correction.findMany({ where: { ...there, code: { in: fixes.map((r) => r.code) } }, select: { code: true } }), (id, code) =>
      tx.correction.update({ where: { id }, data: { code } }),
    );
    const life = await tx.lifecycleEvent.findMany({ where: { ...here, ...story }, select: { id: true, serial: true, date: true, event: true } });
    const lifeKey = (e: { serial: string; date: Date; event: string }) => `${e.serial}|${e.date.toISOString()}|${e.event}`;
    const known = new Set(
      (await tx.lifecycleEvent.findMany({ where: { ...there, serial: { in: life.map((e) => e.serial) } }, select: { serial: true, date: true, event: true } })).map(lifeKey),
    );
    const data = { customerId: to.id };
    const visitIds = { in: visits.map((r) => r.id) };
    await tx.serviceRecord.updateMany({ where: { id: visitIds }, data });
    await tx.attachment.updateMany({ where: { companyId, customerId: from.id, entityType: "RECORD", entityId: visitIds }, data });
    await tx.attachment.updateMany({ where: { companyId, customerId: from.id, entityType: OLD_PICTURE, entityId: { in: rows.map((v) => v.id) } }, data });
    await tx.correction.updateMany({ where: { id: { in: fixes.map((r) => r.id) } }, data });
    await tx.ticket.updateMany({ where: { id: { in: tickets.map((t) => t.id) } }, data });
    await tx.device.updateMany({ where: { id: { in: devices.map((d) => d.id) } }, data });
    await tx.deviceMove.updateMany({ where: { id: { in: moves.map((r) => r.id) } }, data });
    await tx.lifecycleEvent.updateMany({ where: { id: { in: life.filter((e) => !known.has(lifeKey(e))).map((e) => e.id) } }, data });
    await tx.dataCheck.updateMany({ where: { ...here, vid }, data });
    // The new client's list of transporters needs theirs too.
    const names = [...new Set(rows.map((v) => v.transporter).filter((t): t is string => !!t))];
    const firms = await tx.transporter.findMany({ where: { ...here, name: { in: names }, deletedAt: null } });
    await tx.transporter.createMany({
      data: firms.map((t) => ({ ...there, name: t.name, region: t.region, contact: t.contact, phone: t.phone, email: t.email })),
      skipDuplicates: true,
    });
  }

  for (const v of rows)
    await tx.vehicle.update({
      where: { id: v.id },
      data: {
        customerId: to.id,
        fleet: newFleet(v),
        updatedById: note.user.id,
        extra: extraAfter(v.extra, { from: from.key, to: to.key, fleetChanged: newFleet(v) !== v.fleet, undo: m.undo }) as Prisma.InputJsonValue,
      },
    });

  const by = { companyId, userId: note.user.id, byName: note.user.fullName, reason: note.reason || null };
  await tx.auditLog.createMany({
    data: rows.map((v) => ({
      ...by,
      customerId: to.id,
      entityType: "Vehicle",
      entityId: v.id,
      action: m.undo ? "Moved back" : "Moved",
      label: v.plate,
      after: { code: v.code, plate: v.plate },
      changes: [
        ...(away ? [{ field: "client", from: from.name, to: to.name }] : []),
        ...(newFleet(v) !== v.fleet ? [{ field: "fleet", from: v.fleet ?? NONE, to: newFleet(v) ?? NONE }] : []),
      ],
    })),
  });
  // One line for the whole move: the list of recent moves reads it, and an undo knows from it where each one was.
  const fleets = [...new Set(rows.map((v) => newFleet(v) ?? NONE))];
  const what = `${rows.length} vehicle${rows.length === 1 ? "" : "s"} to ${away ? to.name : fleets.length === 1 ? fleets[0] : "their fleets"}`;
  await tx.auditLog.create({
    data: {
      ...by,
      customerId: from.id,
      entityType: ENTITY,
      entityId: note.batch,
      action: m.undo ? BACK : MOVED,
      label: what,
      changes: [],
      before: { items: rows.map((v) => ({ id: v.id, fleet: v.fleet })) },
      after: { fromId: from.id, from: from.name, toId: to.id, to: to.name, fleet: fleets.length === 1 ? fleets[0] : "", count: rows.length, items: rows.map((v) => ({ id: v.id, fleet: newFleet(v) })) },
    },
  });
  // Open pages of both clients refresh.
  for (const id of new Set([from.id, to.id])) await tx.$executeRaw`SELECT pg_notify('portal_changes', ${id})`;
  return result;
}

/** Super admins only, for single vehicles too. */
export const canMove = (user: CurrentUser) => isTopAdmin(user.fsm) && user.fleets === null && !user.transporters.length;
function allowed(user: CurrentUser) {
  if (!canMove(user)) throw new ForbiddenError("Only an admin can move vehicles.");
}
const clientOf = (user: CurrentUser, id: string) => {
  const c = user.clients.find((x) => x.id === id);
  if (!c) throw new ForbiddenError("You cannot open that client.");
  return c;
};
type Saved = { fromId: string; from: string; toId: string; to: string; fleet: string; count: number; items: { id: string; fleet: string | null }[] };

export const movesService = {
  /** `apply` false: what would happen, nothing is written. */
  async move(user: CurrentUser, input: MoveInput, apply: boolean): Promise<MoveResult & { batch: string }> {
    allowed(user);
    const from = clientOf(user, user.client.id);
    const to = clientOf(user, input.toClientId);
    if (from.id === to.id && !input.fleet) throw new BadRequestError("Choose another client, or type the fleet they go to.");
    const batch = randomUUID().slice(0, 8);
    const items = [...new Set(input.ids)].map((id) => ({ id, ...(input.fleet && { fleet: input.fleet }) }));
    const done = await systemTx("move vehicles between clients", user.id, (tx) =>
      run(tx, { companyId: user.client.companyId, from, to, items }, apply ? { batch, reason: input.reason, user } : undefined),
    );
    if (apply && !done.moved) throw new ConflictError(done.skipped[0] ? `Nothing was moved. ${done.skipped[0].plate}: ${done.skipped[0].why}.` : "These vehicles are not in this client any more.");
    return { ...done, batch };
  },

  /** Puts the vehicles of one move back where each of them was. One that was moved again since stays where it is. */
  async undo(user: CurrentUser, batch: string): Promise<MoveResult> {
    allowed(user);
    const companyId = user.client.companyId;
    return systemTx("undo a move of vehicles", user.id, async (tx) => {
      // Two people pressing Undo together: the second one waits here, and then finds it done.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`vehicle-move:${batch}`}))`;
      const log = await tx.auditLog.findMany({ where: { companyId, entityType: ENTITY, entityId: batch }, select: { action: true, before: true, after: true } });
      const move = log.find((l) => l.action === MOVED);
      if (!move) throw new NotFoundError("Move", batch);
      if (log.some((l) => l.action === BACK)) throw new ConflictError("This move was already undone.");
      const was = (move.before as { items: Saved["items"] }).items;
      const saved = move.after as unknown as Saved;
      const from = clientOf(user, saved.toId);
      const to = clientOf(user, saved.fromId);
      const now = new Map(
        (await tx.vehicle.findMany({ where: { companyId, customerId: from.id, deletedAt: null, id: { in: was.map((i) => i.id) } }, select: { id: true, fleet: true } })).map((v) => [v.id, v.fleet]),
      );
      const put = new Map(saved.items.map((i) => [i.id, i.fleet]));
      const items = was.filter((i) => now.has(i.id) && now.get(i.id) === put.get(i.id));
      const done = await run(tx, { companyId, from, to, items, undo: true }, { batch, reason: "Undo", user });
      if (!done.moved) throw new ConflictError("Nothing to undo: these vehicles were moved again since.");
      return done;
    });
  },

  /** The latest moves out of or into this client. */
  async recent(user: CurrentUser) {
    const rows = await systemDb("recent vehicle moves", user.id).auditLog.findMany({
      where: {
        companyId: user.client.companyId,
        entityType: ENTITY,
        OR: [{ customerId: user.client.id }, { after: { path: ["toId"], equals: user.client.id } }],
      },
      select: { entityId: true, action: true, after: true, reason: true, byName: true, createdAt: true },
      orderBy: { createdAt: "desc" },
      take: 40,
    });
    const undone = new Set(rows.filter((r) => r.action === BACK).map((r) => r.entityId));
    return rows
      .filter((r) => r.action === MOVED)
      .slice(0, 10)
      .map((r) => {
        const a = r.after as unknown as Saved;
        return { batch: r.entityId, at: r.createdAt, by: r.byName ?? "", reason: r.reason ?? "", from: a.from, to: a.to, fleet: a.fleet, count: a.count, undone: undone.has(r.entityId) };
      });
  },
};