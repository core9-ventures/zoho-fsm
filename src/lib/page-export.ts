import type { DsShell } from "@/lib/ds/shell";
import { placeOf, type MenuModule } from "./modules";
import type { AppRole } from "./roles";

/**
 * The pages whose Excel file comes from /api/v1/page-export, with the file's name. Every other list page has a button of
 * its own. Used by the frame (show the button) and by the route (refuse), so the two never disagree.
 */
export const PAGE_EXPORTS: Record<string, { file: string; /** The page draws the button itself. */ inPage?: boolean }> = {
  "/dashboard": { file: "operations-and-revenue" },
  "/ds/dashboard": { file: "fleet-performance" },
  "/dispatch": { file: "dispatch-board" },
  "/live-map": { file: "technician-locations" },
  "/live-map/jobs": { file: "job-locations" },
  "/ds/field": { file: "my-work" },
  "/ds/fleet": { file: "vehicles" },
  "/ds/service": { file: "service-and-tampering" },
  "/ds/installation": { file: "installations" },
  "/installations/drivesense": { file: "installations" },
  "/ds/pictures": { file: "photo-library" },
  "/tower/safety": { file: "safety" },
  "/tower/trends": { file: "trend-analysis" },
  "/ds/devices": { file: "devices" },
  "/ds/inventory": { file: "inventory" },
  "/nd/tamper": { file: "trip-monitoring" },
  "/nd/entries": { file: "pre-trip-inspection" },
  "/nd/redo": { file: "device-recovery" },
  "/nd/chat": { file: "nd-team-chat", inPage: true },
  "/nd/sites": { file: "site-coverage" },
  "/ds/activity": { file: "activity-log" },
  "/ds/users": { file: "client-access" },
  "/roles": { file: "roles" },
  "/checklists": { file: "checklists" },
  "/companies": { file: "companies" },
};

const OFFICE: AppRole[] = ["SUPER_ADMIN", "ADMIN", "DISPATCHER"];

/**
 * This page's Excel file for this person, or null. The page must be in their own menu. With DriveSense access the "Export
 * data" right decides; without it only the office may (technicians and gate staff may not).
 */
export function exportFor(
  user: { role: AppRole },
  ds: Pick<DsShell, "canExport"> | null,
  menu: MenuModule[],
  page: string,
) {
  const found = Object.hasOwn(PAGE_EXPORTS, page) ? PAGE_EXPORTS[page] : null;
  if (!found || placeOf(menu, page)?.tab.href !== page) return null;
  return (ds ? ds.canExport : OFFICE.includes(user.role)) ? found : null;
}
