import type { AppRole } from "@/lib/roles";
import { hasPermission, permissionForPage, type AppPermission } from "@/lib/permissions";

/**
 * DriveSense pages merged into a FieldServe page (ds-job merge, step by step). For FieldServe staff the DriveSense menu
 * leaves these out and their old /ds links redirect; DriveSense-only people keep the /ds page.
 */
export const MERGED_PAGES: Record<string, { fsmPage: string; href: string }> = {
  installation: { fsmPage: "/installations", href: "/installations/drivesense" },
};

type FsmUser = { role: AppRole; customRoleId: string | null; permissions: AppPermission[] };

/** Whether this person opens the FieldServe page itself (FieldServe office staff with access to it). */
export function opensFsmPage(user: FsmUser, fsmPage: string): boolean {
  if (user.role !== "ADMIN" && user.role !== "DISPATCHER") return false;
  if (!user.customRoleId) return true;
  const permission = permissionForPage(fsmPage);
  return !!permission && hasPermission(user.permissions, permission);
}

/** Where a merged DriveSense page lives for this person, or null to keep the /ds page. */
export function mergedHref(user: FsmUser, key: string): string | null {
  const m = MERGED_PAGES[key];
  return m && opensFsmPage(user, m.fsmPage) ? m.href : null;
}

/** DriveSense menu keys this person sees on the FieldServe side instead. */
export function mergedKeys(user: FsmUser): string[] {
  return Object.keys(MERGED_PAGES).filter((k) => mergedHref(user, k));
}
