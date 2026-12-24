import "server-only";
import type { AppDb } from "@/lib/ds/db";
import type { TicketCategory } from "./zoho";

export type ZohoTicketRow = { code: string; plate: string; date: string; status: string; closed: string };

/**
 * The Zoho tickets of one module (Service, Installation or Repair), open ones first. Only the plate, dates and status are
 * kept from Zoho: ticket text and Zoho links never reach the portal, so clients cannot see them.
 */
export async function zohoTickets(db: AppDb, category: Exclude<TicketCategory, "Tampering">, limit = 200) {
  const rows = await db.ticket.findMany({ where: { category }, orderBy: { date: "desc" }, take: 2000 });
  const iso = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : "");
  const all: ZohoTicketRow[] = rows.map((t) => ({
    code: t.code,
    plate: t.plate ?? "",
    date: iso(t.date),
    status: t.status,
    closed: iso(t.closed),
  }));
  const open = all.filter((t) => t.status !== "Closed");
  return {
    open,
    closed: all.length - open.length,
    rows: [...open, ...all.filter((t) => t.status === "Closed")].slice(0, limit),
  };
}
