import { route } from "@/lib/ds/api";
import { NotFoundError } from "@/lib/ds/errors";
import { AREAS, IMPORT, type Area } from "@/modules/ds/bulk/bulk.rules";

/** GET /api/v1/imports/template?area=Fleet — an empty CSV with the area's columns (* = required). */
export const GET = route({}, async ({ req }) => {
  const area = req.nextUrl.searchParams.get("area") as Area;
  if (!AREAS.includes(area)) throw new NotFoundError("Import area", String(area));
  return new Response(`${IMPORT[area].join(",")}\n`, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${area.toLowerCase()}-import-template.csv"`,
    },
  });
});
