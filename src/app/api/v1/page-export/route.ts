import { z } from "zod";
import { publicRoute } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { getCurrentUser as getDsUser } from "@/lib/ds/auth";
import { mergedKeys } from "@/lib/ds/merged-pages";
import { DS_FSM_ROLES } from "@/lib/ds/roles";
import { getDsShell } from "@/lib/ds/shell";
import { ForbiddenError } from "@/lib/errors";
import { buildBook, todayStamp, xlsxResponse } from "@/lib/excel";
import { menuOf, widgetsFor } from "@/lib/menu";
import { placeOf } from "@/lib/modules";
import { exportFor } from "@/lib/page-export";
import { hasPermission } from "@/lib/permissions";
import { dashOf } from "@/modules/overview";
import { sheetsOf, summarySheet } from "@/modules/page-export";

const query = z.object({ page: z.string().max(60) });

/**
 * GET /api/v1/page-export?page=/ds/fleet: everything one page lists, as an Excel file.
 * Signed-in people only (checked here, like /overview). The page must be in the person's own menu and they must be
 * allowed to export (lib/page-export.ts, the same rule that shows the button).
 */
export const GET = publicRoute({ query }, async ({ req, query: { page } }) => {
  const user = await requireUser(req.headers);
  const dsAllowed = DS_FSM_ROLES.includes(user.role) && (!user.customRoleId || hasPermission(user.permissions, "ds:view"));
  const [shell, ds] = dsAllowed ? await Promise.all([getDsShell(mergedKeys(user)), getDsUser().catch(() => null)]) : [null, null];
  const menu = menuOf(user, shell);
  const found = exportFor(user, shell, menu, page);
  if (!found) throw new ForbiddenError("Your account cannot download this page.");

  const place = placeOf(menu, page)!;
  const pages = new Set(menu.flatMap((m) => m.pages.flatMap((p) => p.tabs.map((t) => t.href))));
  const scope = [ds?.client.name, ds?.viewFleets.join(", ")].filter(Boolean).join(", ") || "All clients";
  const [sheets, dash] = await Promise.all([
    sheetsOf(page, { user, ds }),
    place.page.key && widgetsFor(user, shell)
      ? dashOf(place.page.key, { user, ds, open: (href) => pages.has(href) })
      : null,
  ]);
  const whole = typeof dash?.whole === "string" ? dash.whole : dash?.whole ? "All clients" : scope;
  const file = await buildBook([...(dash ? [summarySheet(dash, whole)] : []), ...sheets]);
  return xlsxResponse(file, `${found.file}-${todayStamp()}.xlsx`);
});
