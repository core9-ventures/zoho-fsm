import "server-only";
import type { OverviewContext } from "./overview.service";
import type { CurrentUser } from "@/lib/auth";
import { getCurrentUser as getDsUser } from "@/lib/ds/auth";
import { mergedKeys } from "@/lib/ds/merged-pages";
import { DS_FSM_ROLES } from "@/lib/ds/roles";
import { getDsShell } from "@/lib/ds/shell";
import { menuOf } from "@/lib/menu";
import { hasPermission } from "@/lib/permissions";

/** This person's menu, and what the counters may count for them: only what their own menu opens. */
export async function viewerOf(user: CurrentUser) {
  const dsAllowed = DS_FSM_ROLES.includes(user.role) && (!user.customRoleId || hasPermission(user.permissions, "ds:view"));
  const [shell, ds] = dsAllowed ? await Promise.all([getDsShell(mergedKeys(user)), getDsUser().catch(() => null)]) : [null, null];
  const menu = menuOf(user, shell);
  const pages = new Set(menu.flatMap((m) => m.pages.flatMap((p) => p.tabs.map((t) => t.href))));
  const context: OverviewContext = { user, ds, open: (href) => pages.has(href) };
  return { shell, ds, menu, context };
}
