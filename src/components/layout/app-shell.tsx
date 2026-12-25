"use client";

import { Home, Menu, Plus, Truck, Wrench, Zap } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useMemo, useState } from "react";
import { ModuleBar, PageTabs, PhoneMenu } from "./module-menu";
import { NotificationBell } from "./notification-bell";
import { ThemeToggle } from "./theme-toggle";
import { UserMenu, type MenuUser } from "./user-menu";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { AskPanel } from "@/components/ds/layout/ask-panel";
import { ClientPicker } from "@/components/ds/layout/client-picker";
import { FleetPicker } from "@/components/ds/layout/fleet-picker";
import { GlobalSearch } from "@/components/ds/layout/global-search";
import { LiveUpdates } from "@/components/ds/layout/live-updates";
import { ViewSwitch } from "@/components/ds/layout/view-switch";
import type { Design } from "@/lib/ds/design";
import type { DsShell } from "@/lib/ds/shell";
import { menuFor } from "@/lib/modules";
import { navFor } from "@/lib/nav";
import { hasPermission, permissionForPage } from "@/lib/permissions";

/**
 * The one frame for all of FieldServe, DriveSense service included: a top bar, the modules under it, and the tabs of the open page.
 * For people with DriveSense access the top bar also carries its client and fleet pickers, plate search, Tech/Admin
 * view, Live and Ask (on every page); on a phone, DriveSense pages get their bottom bar.
 */
export function AppShell({
  user,
  design,
  ds = null,
  children,
}: {
  user: MenuUser;
  design: Design;
  ds?: DsShell | null;
  children: React.ReactNode;
}) {
  const [mobileOpen, setMobileOpen] = useState(false);
  const pathname = usePathname();
  const onDs = !!ds && (pathname === "/ds" || pathname.startsWith("/ds/"));
  const hasDsMenu = !!ds && ds.nav.length > 0;
  const menu = useMemo(() => {
    const fsm = navFor(user.role).filter((item) => {
      if (!user.customRoleId) return true;
      if (item.href === "/roles") return false;
      const permission = permissionForPage(item.href);
      return !!permission && hasPermission(user.permissions, permission);
    });
    return menuFor({ fsm: fsm.map((n) => n.href), ds: ds?.nav ?? [], visits: !!ds?.canCreate });
  }, [user.role, user.customRoleId, user.permissions, ds]);

  return (
    <div className="flex h-svh overflow-hidden">
      <Sheet open={mobileOpen} onOpenChange={setMobileOpen}>
        <SheetContent side="left" className="w-72 gap-0 p-0">
          <SheetHeader>
            <SheetTitle>FieldServe</SheetTitle>
          </SheetHeader>
          {ds?.view && hasDsMenu && (
            <div className="px-3 pb-3">
              <ViewSwitch view={ds.view} />
            </div>
          )}
          <PhoneMenu menu={menu} pathname={pathname} onNavigate={() => setMobileOpen(false)} />
        </SheetContent>
      </Sheet>
      <div className="flex h-svh min-w-0 flex-1 flex-col">
        {/* On a phone the fleet box and the search get a line of their own, so nothing is squeezed or overlaps. */}
        <header className="bg-background z-20 flex min-h-14 shrink-0 flex-wrap items-center gap-2 border-b px-4 py-2 md:h-14 md:flex-nowrap md:py-0">
          <Button
            variant="ghost"
            size="icon"
            className="md:hidden"
            aria-label="Open menu"
            onClick={() => setMobileOpen(true)}
          >
            <Menu className="size-5" />
          </Button>
          <Link href={menu[0]?.pages[0].tabs[0].href ?? "/account"} className="mr-2 hidden shrink-0 items-center gap-2 md:flex">
            <span className="bg-primary text-primary-foreground flex size-8 items-center justify-center rounded-md">
              <Wrench className="size-4" />
            </span>
            <span className="ds-num hidden font-semibold lg:inline">FieldServe</span>
          </Link>
          {/* These shrink on narrow screens so the right-hand buttons always fit. */}
          <div className={`flex min-w-0 flex-1 items-center gap-2 ${hasDsMenu ? "md:flex-initial" : ""}`}>
            {ds && ds.clients.length > 1 ? (
              <ClientPicker clients={ds.clients} customerId={ds.customerId} />
            ) : (
              <div className="text-muted-foreground min-w-0 shrink truncate text-sm">
                {ds
                  ? (ds.clients.find((c) => c.id === ds.customerId)?.name ?? user.companyName)
                  : (user.companyName ?? "FieldServe platform")}
              </div>
            )}
          </div>
          {hasDsMenu && (
            <div className="order-last flex min-w-0 basis-full items-center gap-2 md:order-none md:flex-1 md:basis-0">
              {ds.fleets.length > 1 && <FleetPicker key={ds.customerId} fleets={ds.fleets} picked={ds.fleet} />}
              <div className="min-w-24 flex-1 md:max-w-72">
                <GlobalSearch />
              </div>
            </div>
          )}
          <div className="flex shrink-0 items-center gap-1">
            {hasDsMenu && ds.view && <ViewSwitch view={ds.view} className="hidden lg:flex" />}
            {hasDsMenu && <LiveUpdates />}
            {hasDsMenu && <AskPanel />}
            <NotificationBell />
            <ThemeToggle />
            <UserMenu user={user} design={design} help={!!ds} />
          </div>
        </header>
        <ModuleBar menu={menu} pathname={pathname} />
        <main className={`min-h-0 flex-1 overflow-y-auto p-4 md:p-6 ${onDs && hasDsMenu ? "pb-24" : ""}`}>
          <PageTabs menu={menu} pathname={pathname} />
          {children}
        </main>
        {onDs && hasDsMenu && <MobileNav ds={ds} />}
      </div>
    </div>
  );
}

/** DriveSense phone bottom bar (old portal: #mobNav): Home, Fleet, New, Service, Install. Hidden pages are left out. */
function MobileNav({ ds }: { ds: DsShell }) {
  const pathname = usePathname();
  const allowed = new Set(ds.nav.map((n) => n.key));
  const items = [
    { href: ds.home, label: "Home", icon: Home, show: true },
    { href: "/ds/fleet", label: "Fleet", icon: Truck, show: allowed.has("fleet") },
    { href: "/ds/visit", label: "Log visit", icon: Plus, show: ds.canCreate, primary: true },
    { href: "/ds/service", label: "Service", icon: Wrench, show: allowed.has("service") },
    { href: "/ds/installation", label: "Install", icon: Zap, show: allowed.has("installation") },
  ].filter((i) => i.show);
  return (
    <nav className="bg-background fixed inset-x-0 bottom-0 z-30 flex border-t pb-[env(safe-area-inset-bottom)] md:hidden">
      {items.map(({ href, label, icon: Icon, primary }) => {
        const on = pathname === href || pathname.startsWith(`${href}/`);
        return (
          <Link
            key={href}
            href={href}
            className={`flex flex-1 flex-col items-center gap-0.5 py-2 text-[11px] ${on ? "text-primary font-medium" : "text-muted-foreground"}`}
          >
            <span className={primary ? "bg-primary text-primary-foreground rounded-full p-1.5" : ""}>
              <Icon className="size-5" />
            </span>
            {label}
          </Link>
        );
      })}
    </nav>
  );
}
