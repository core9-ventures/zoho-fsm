import { z } from "zod";
import { route } from "@/lib/api";
import { buildWorkbook, todayStamp, xlsxResponse } from "@/lib/excel";
import { HEALTH_TABS, inHealthTab, OFFLINE_AGES, offlineAge, towerService, towerView, type HealthTab } from "@/modules/tower";

const pk = (d: Date | null | undefined) => (d ? new Date(d.getTime() + 5 * 3_600_000).toISOString().slice(0, 16).replace("T", " ") : "");
const query = z.object({
  tab: z.enum(HEALTH_TABS.map((t) => t.key) as [HealthTab, ...HealthTab[]]).default("offline"),
  age: z.enum(["", ...OFFLINE_AGES.map((a) => a.key)]).catch(""),
  customer: z.string().max(40).optional(),
  search: z.string().max(100).optional(),
});

/** GET /api/v1/tower/export?tab&customer&search: one vehicle health list as an Excel file (times in Pakistan time). */
export const GET = route({ roles: ["ADMIN", "DISPATCHER"], query }, async ({ db, user, query: q }) => {
  const { filter } = await towerView(db, user, q.customer);
  const rows = (await towerService.health(db, user, { ...filter, search: q.search })).filter(
    (v) => inHealthTab(v, q.tab) && (!q.age || q.tab !== "offline" || offlineAge(v.tower) === q.age),
  );
  const file = await buildWorkbook({
    name: HEALTH_TABS.find((t) => t.key === q.tab)!.label,
    headers: [
      "Vehicle",
      "Client",
      "Fleet",
      "Transporter",
      "Device",
      "Last online",
      "Last alert",
      "Camera blocked (48 hours)",
      "Device faults (48 hours)",
      "Out of use reason",
      "Last reading",
    ],
    textColumns: [1, 5],
    rows: rows.map((v) => [
      v.plate,
      v.customer.name,
      v.fleet,
      v.transporter,
      v.tower?.deviceId ?? "",
      pk(v.tower?.lastSeenAt),
      pk(v.tower?.lastAlertAt),
      v.blocked,
      v.faults.map((f) => `${f.label} (${f.count})`).join(", "),
      v.tower?.outReason ?? "",
      pk(v.tower?.checkedAt),
    ]),
  });
  return xlsxResponse(file, `vehicle-health-${q.tab}-${todayStamp()}.xlsx`);
});
