import { route } from "@/lib/ds/api";
import { NotFoundError } from "@/lib/ds/errors";
import { can } from "@/lib/ds/permissions";
import { todayIn } from "@/lib/ds/tz";
import { loadDrill } from "@/modules/ds/boards";
import { toCsv, toXlsx } from "@/modules/ds/reports";

/** GET /api/v1/boards/drill?code=&w=&g=&g2=&format=csv|xlsx — the records behind a figure, all of them. Needs `export`. */
export const GET = route({ access: (u) => can(u, "export") }, async ({ user, req }) => {
  const q = req.nextUrl.searchParams;
  const d = await loadDrill(
    user,
    q.get("code") ?? "",
    q.get("w") ?? "",
    q.get("g") || undefined,
    q.get("g2") || undefined,
  );
  if (!d) throw new NotFoundError("Widget", q.get("w") ?? "");
  const rows = d.rows.map((r) => r.cells);
  const name = `${d.noun}-${todayIn(user.client.timeZone)}`;
  if (q.get("format") === "xlsx") {
    const buf = await toXlsx(d.title, d.head, rows);
    return new Response(new Uint8Array(buf), {
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="${name}.xlsx"`,
      },
    });
  }
  return new Response(toCsv(d.head, rows), {
    headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${name}.csv"` },
  });
});
