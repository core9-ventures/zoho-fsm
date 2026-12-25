// The looks (Design in the user menu): Futuristic, ds-job's old Classic, and the plain Modern. Fonts ship with
// the app (@fontsource), so the build never downloads them; a font file loads only when a page uses it.
import "@fontsource-variable/inter";
import "@fontsource-variable/space-grotesk";
import "@fontsource-variable/jetbrains-mono";
import "./design.css";
import "./design-future.css";
import { redirect } from "next/navigation";
import { headers } from "next/headers";
import { auth } from "@/auth";
import { AppShell } from "@/components/layout/app-shell";
import { dbFor, getCurrentUser } from "@/lib/auth";
import { hasPermission, homeForPermissions, permissionForPage } from "@/lib/permissions";
import { DsDesign } from "@/components/ds/layout/ds-design";
import { plainFor } from "@/lib/ds/design";
import { currentDesign } from "@/lib/ds/design.server";
import { DS_FSM_ROLES } from "@/lib/ds/roles";
import { getDsShell } from "@/lib/ds/shell";
import { mergedKeys } from "@/lib/ds/merged-pages";

export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
  const session = await auth();
  if (!session?.user) redirect("/login");

  // Live account check: a deactivated user / disabled company is signed out right away.
  const user = await getCurrentUser();
  if (!user) redirect("/api/session/end?reason=inactive");
  const pathname = (await headers()).get("x-pathname") ?? "";
  const permission = permissionForPage(pathname);
  if (
    user.customRoleId &&
    (pathname === "/roles" || (permission !== null && !hasPermission(user.permissions, permission)))
  ) {
    redirect(homeForPermissions(user.role, user.permissions));
  }

  const company = user.companyId
    ? await dbFor(user).company.findUnique({ where: { id: user.companyId }, select: { name: true } })
    : null;
  // DriveSense service (ds-job merge): its menu group and top-bar controls, for people with DriveSense access.
  const dsAllowed =
    DS_FSM_ROLES.includes(user.role) &&
    (!user.customRoleId || hasPermission(user.permissions, "ds:view"));
  const [chosen, ds] = await Promise.all([currentDesign(), dsAllowed ? getDsShell(mergedKeys(user)) : Promise.resolve(null)]);

  const design = plainFor(user.role, ds?.view) ? "modern" : chosen;

  return (
    <div className="ds" data-design={design}>
      <DsDesign design={design} />
    <AppShell
      design={design}
      ds={ds}
      user={{
        name: user.fullName,
        email: user.email,
        role: user.role,
        customRoleId: user.customRoleId,
        customRoleName: user.customRoleName,
        permissions: user.permissions,
        companyName: company?.name ?? null,
      }}
    >
      {children}
    </AppShell>
    </div>
  );
}
