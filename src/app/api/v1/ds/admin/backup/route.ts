import { route } from "@/lib/ds/api";
import { todayIn } from "@/lib/ds/tz";
import { backupExport } from "@/modules/ds/admin";

/** GET /api/v1/admin/backup — the client's portal data and files as a "drivesense-portal-backup" JSON. Super Admin. */
export const GET = route({ access: (u) => u.role === "SUPER_ADMIN" }, async ({ user }) => {
  const b = await backupExport(user);
  return new Response(JSON.stringify(b), {
    headers: {
      "Content-Type": "application/json",
      "Content-Disposition": `attachment; filename="drivesense-backup-${user.client.key}-${todayIn(user.client.timeZone)}.json"`,
    },
  });
});
