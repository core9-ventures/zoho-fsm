import { z } from "zod";
import { publicRoute } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { getCurrentUser as getDsUser } from "@/lib/ds/auth";
import { mergedKeys } from "@/lib/ds/merged-pages";
import { DS_FSM_ROLES } from "@/lib/ds/roles";
import { getDsShell } from "@/lib/ds/shell";
import { ForbiddenError } from "@/lib/errors";
import { menuOf, widgetsFor } from "@/lib/menu";
import { hasPermission } from "@/lib/permissions";
import { dashOf } from "@/modules/overview";

const query = z.object({ page: z.string().max(60) });

/**
 * GET /api/v1/overview?page=work/jobs — the counters and charts shown on the screens of one sub-module.
 * Signed-in people only (checked here, not by one permission: a sub-module can hold pages of several). The person's own
 * menu decides which sub-modules they may ask for and which numbers are in the answer.
 */
export const GET = publicRoute({ query }, async ({ req, query: { page } }) => {
  const user = await requireUser(req.headers);
  const dsAllowed = DS_FSM_ROLES.includes(user.role) && (!user.customRoleId || hasPermission(user.permissions, "ds:view"));
  const [shell, ds] = dsAllowed ? await Promise.all([getDsShell(mergedKeys(user)), getDsUser().catch(() => null)]) : [null, null];
  const menu = menuOf(user, shell);
  const mine = menu.some((m) => m.pages.some((p) => p.key && `${m.key}/${p.key}` === page));
  if (!mine || !widgetsFor(user, shell)) throw new ForbiddenError("This page is not available to you.");
  const pages = new Set(menu.flatMap((m) => m.pages.flatMap((p) => p.tabs.map((t) => t.href))));
  const dash = await dashOf(page, { user, ds, open: (href) => pages.has(href) });
  return { dash, scope: [ds?.client.name, ds?.viewFleets.join(", ")].filter(Boolean).join(" · ") };
});
