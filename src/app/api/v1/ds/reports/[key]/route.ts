import { route } from "@/lib/ds/api";
import { NotFoundError } from "@/lib/ds/errors";
import { can } from "@/lib/ds/permissions";
import { todayIn } from "@/lib/ds/tz";
import { buildReport, REPORTS, toCsv, toXlsx, type ReportKey } from "@/modules/ds/reports";

/** GET /api/v1/reports/{key}?format=csv|xlsx — needs `export` (enforced here; the old portal only hid the buttons). */
export const GET = route({ access: (u) => can(u, "export") }, async ({ user, params, req }) => {
  if (!REPORTS.some((r) => r[0] === params.key)) throw new NotFoundError("Report", params.key);
  const r = await buildReport(user, params.key as ReportKey);
  const rows = r.rows.map((row) => row.map((c, j) => (typeof c === "number" && r.head[j].includes("%") ? `${c}%` : c)));
  const name = `${params.key}-${todayIn(user.client.timeZone)}`;
  if (req.nextUrl.searchParams.get("format") === "xlsx") {
    const buf = await toXlsx(r.title, r.head, rows);
    return new Response(new Uint8Array(buf), {
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="${name}.xlsx"`,
      },
    });
  }
  return new Response(toCsv(r.head, rows), {
    headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${name}.csv"` },
  });
});
