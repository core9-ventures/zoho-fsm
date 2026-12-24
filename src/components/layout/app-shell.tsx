"use client";

import { Home, Menu, Plus, Truck, Wrench, Zap } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { AppSidebar } from "./app-sidebar";
import { ThemeToggle } from "./theme-toggle";
import { UserMenu, type MenuUser } from "./user-menu";
import { Button } from "@/components/ui/button";
import { AskPanel } from "@/components/ds/layout/ask-panel";
import { ClientPicker } from "@/components/ds/layout/client-picker";
import { FleetPicker } from "@/components/ds/layout/fleet-picker";
import { GlobalSearch } from "@/components/ds/layout/global-search";
import { LiveUpdates } from "@/components/ds/layout/live-updates";
import { ViewSwitch } from "@/components/ds/layout/view-switch";
import type { Design } from "@/lib/ds/design";
import type { DsShell } from "@/lib/ds/shell";

/**
 * The one frame for all of FieldServe, DriveSense service included: collapsible sidebar (overlay on phones) + top bar.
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

  return (
    <div className="flex h-svh overflow-hidden">
      <AppSidebar
        role={user.role}
        customRoleId={user.customRoleId}
        permissions={user.permissions}
        ds={ds}
        mobileOpen={mobileOpen}
        onNavigate={() => setMobileOpen(false)}
      />
      {mobileOpen && (
        <button
          aria-label="Close menu"
          className="fixed inset-0 z-30 bg-black/40 md:hidden"
          onClick={() => setMobileOpen(false)}
        />
      )}

      <div className="flex h-svh min-w-0 flex-1 flex-col">
        <header className="bg-background z-20 flex h-14 shrink-0 items-center gap-2 border-b px-4">
          <Button
            variant="ghost"
            size="icon"
            className="md:hidden"
            aria-label="Open menu"
            onClick={() => setMobileOpen(true)}
          >
            <Menu className="size-5" />
          </Button>
          {/* Shrinks on narrow screens so the right-hand buttons always fit. */}
          <div className="flex min-w-0 flex-1 items-center gap-2">
            {ds && ds.clients.length > 1 ? (
              <ClientPicker clients={ds.clients} customerId={ds.customerId} />
            ) : (
              <div className="text-muted-foreground min-w-0 shrink truncate text-sm">
                {ds
                  ? (ds.clients.find((c) => c.id === ds.customerId)?.name ?? user.companyName)
                  : (user.companyName ?? "FieldServe platform")}
              </div>
            )}
            {hasDsMenu && ds.fleets.length > 1 && (
              <FleetPicker key={ds.customerId} fleets={ds.fleets} picked={ds.fleet} />
            )}
            {hasDsMenu && (
              <div className="min-w-0 flex-1 md:max-w-72">
                <GlobalSearch />
              </div>
            )}
          </div>
          <div className="flex shrink-0 items-center gap-1">
            {hasDsMenu && ds.view && <ViewSwitch view={ds.view} className="hidden lg:flex" />}
            {hasDsMenu && <LiveUpdates />}
            {hasDsMenu && <AskPanel />}
            <ThemeToggle />
            <UserMenu user={user} design={design} help={!!ds} />
          </div>
        </header>
        <main className={`min-h-0 flex-1 overflow-y-auto p-4 md:p-6 ${onDs && hasDsMenu ? "pb-24" : ""}`}>{children}</main>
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
