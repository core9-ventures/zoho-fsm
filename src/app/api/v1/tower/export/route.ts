import { z } from "zod";
import { route } from "@/lib/api";
import { requirePagePermission } from "@/lib/auth";
import { ForbiddenError } from "@/lib/errors";
import { buildBook, todayStamp, xlsxResponse } from "@/lib/excel";
import { healthSheets, shiftService, shiftSheets, towerService, towerView, type ClientRows, type TowerClient } from "@/modules/tower";

const PERIOD = { "1": "Last 24 hours", "3": "Last 3 days", "7": "Last 7 days" } as const;
const query = z.object({
  report: z.enum(["health", "shifts"]).default("health"),
  /** "1": every client this person may open, each on its own sheets. */
  all: z.enum(["", "1"]).catch(""),
  customer: z.string().max(40).optional(),
  days: z.enum(["1", "3", "7"]).catch("1"),
});

/**
 * GET /api/v1/tower/export?report=health|shifts&all&customer&days: the whole Vehicle health or Driver shifts report as
 * an Excel file, for the client on the screen or for all clients.
 */
export const GET = route({ roles: ["ADMIN", "DISPATCHER"], query }, async ({ db, user, query: q }) => {
  requirePagePermission(user, `/tower/${q.report}`);
  const view = await towerView(db, user, q.customer);
  if (!view.canExport) throw new ForbiddenError("Your account cannot download this page.");
  const here: TowerClient = { name: view.client?.name ?? "No client", fleets: view.fleets, filter: view.filter };

  /** One client after the other, to go easy on the memory. A client without vehicles gets no sheet in the file of all clients. */
  const read = async <T,>(rows: (c: TowerClient) => Promise<T[]>): Promise<ClientRows<T>[]> => {
    const out: ClientRows<T>[] = [];
    for (const c of q.all ? view.every : [here]) out.push({ name: c.name, fleets: c.fleets, rows: await rows(c) });
    const filled = out.filter((c) => c.rows.length);
    return filled.length ? filled : out.slice(0, 1);
  };
  const now = new Date();
  const from = new Date(now.getTime() - Number(q.days) * 86_400_000);
  const sheets =
    q.report === "health"
      ? healthSheets(await read((c) => towerService.health(db, user, c.filter)))
      : shiftSheets(await read((c) => shiftService.list(db, user, c.filter, from, now)), PERIOD[q.days]);

  const who = q.all ? "all-clients" : here.name.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "client";
  return xlsxResponse(await buildBook(sheets), `${q.report === "health" ? "vehicle-health" : "driver-shifts"}-${who}-${todayStamp()}.xlsx`);
});