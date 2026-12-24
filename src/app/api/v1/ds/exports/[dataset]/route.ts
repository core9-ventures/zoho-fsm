import { route } from "@/lib/ds/api";
import { NotFoundError } from "@/lib/ds/errors";
import { can } from "@/lib/ds/permissions";
import { todayIn } from "@/lib/ds/tz";
import { DATASETS, exportDataset, type Dataset } from "@/modules/ds/admin";
import { toCsv, toXlsx } from "@/modules/ds/reports";

/** GET /api/v1/exports/{dataset}?format=csv|xlsx — Admin › Export center; needs `export`. */
export const GET = route({ access: (u) => can(u, "export") }, async ({ user, params, req }) => {
  if (!(params.dataset in DATASETS)) throw new NotFoundError("Dataset", params.dataset);
  const ds = params.dataset as Dataset;
  const { head, rows } = await exportDataset(user, ds);
  const name = `${ds}-${todayIn(user.client.timeZone)}`;
  if (req.nextUrl.searchParams.get("format") === "xlsx") {
    const buf = await toXlsx(DATASETS[ds], head, rows);
    return new Response(new Uint8Array(buf), {
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="${name}.xlsx"`,
      },
    });
  }
  return new Response(toCsv(head, rows), {
    headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${name}.csv"` },
  });
});
