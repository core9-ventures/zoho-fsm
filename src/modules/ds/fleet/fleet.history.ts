import "server-only";
import { dbFor, type CurrentUser } from "@/lib/ds/auth";
import type { Fleet } from "./fleet.service";

const iso = (d: Date) => d.toISOString().slice(0, 10);

export type LifeEvent = {
  date: string;
  kind: "record" | "case" | "lifecycle" | "move";
  title: string;
  tags: string[];
  note: string;
  href?: string;
};

/**
 * A vehicle's whole life, newest first (legacy cases.js:52-61 vehicleLife): its records, reported tampering cases,
 * device lifecycle from the old sources, and device moves made in the portal.
 */
export async function vehicleLife(
  user: CurrentUser,
  fleet: Fleet,
  vid: string,
  showPics: boolean,
): Promise<LifeEvent[]> {
  const db = dbFor(user);
  const [lifecycle, moves] = await Promise.all([
    db.lifecycleEvent.findMany({ where: { vid }, orderBy: { date: "desc" } }),
    db.deviceMove.findMany({ where: { vid }, orderBy: { at: "desc" } }),
  ]);
  const ev: LifeEvent[] = [];
  for (const r of fleet.rByVAll[vid] ?? []) {
    const n = showPics ? r.evidence.length + Object.keys(r.links ?? {}).length : 0;
    ev.push({
      date: r.date ?? "",
      kind: "record",
      title: r.type,
      tags: r.tampering,
      note: n ? `${n} picture${n === 1 ? "" : "s"}` : "",
      href: `/ds/records/${encodeURIComponent(r.id)}`,
    });
  }
  for (const c of fleet.cByV[vid] ?? [])
    if (c.ticket)
      ev.push({
        date: c.ticket.date,
        kind: "case",
        title: "Tampering reported",
        tags: c.tampering,
        note: c.status === "Closed" ? "Closed" : "Open",
        href: `/ds/service/cases/${encodeURIComponent(c.id)}`,
      });
  for (const e of lifecycle)
    ev.push({ date: iso(e.date), kind: "lifecycle", title: `Device ${e.event}`, tags: [], note: e.serial });
  for (const m of moves)
    ev.push({ date: iso(m.at), kind: "move", title: `Device ${m.to ?? "moved"}`, tags: [], note: m.serial });
  return ev.sort((a, b) => b.date.localeCompare(a.date));
}

export type Evidence = { id: string; fileName: string; kind: string; category: string | null; slot: string | null; updatedAt: Date };

/** Files attached to records (evidence), grouped by record id → list. */
export async function evidenceFor(user: CurrentUser, recordIds: string[]) {
  if (!recordIds.length)
    return new Map<string, Evidence[]>();
  const rows = await dbFor(user).attachment.findMany({
    where: { entityType: "RECORD", entityId: { in: recordIds } },
    select: { id: true, entityId: true, fileName: true, kind: true, category: true, slot: true, updatedAt: true },
    orderBy: { createdAt: "asc" },
  });
  const out = new Map<string, Evidence[]>();
  for (const r of rows) (out.get(r.entityId) ?? out.set(r.entityId, []).get(r.entityId)!).push(r);
  return out;
}
