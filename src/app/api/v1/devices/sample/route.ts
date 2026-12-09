import { route } from "@/lib/api";
import { sampleWorkbook } from "@/modules/devices";

/** GET /api/v1/devices/sample — the example Excel file (dummy rows) to fill and upload. */
export const GET = route({ roles: ["ADMIN", "DISPATCHER"] }, async () => {
  const body = await sampleWorkbook();
  return new Response(new Uint8Array(body), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": 'attachment; filename="device-stock-sample.xlsx"',
      "Cache-Control": "no-store",
    },
  });
});
