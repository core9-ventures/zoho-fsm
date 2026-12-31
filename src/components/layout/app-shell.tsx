"use client";

import { Home, Menu, Plus, Truck, Wrench, Zap } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useMemo, useState } from "react";
import { BackBar, KeepPlace } from "./keep-place";
import { LoadingBar } from "./loading-bar";
import { Logo } from "./logo";
import { ModuleBar, PageTabs, PhoneMenu, SettingsGear, SideMenu } from "./module-menu";
import { NotificationBell } from "./notification-bell";
import { ThemeToggle } from "./theme-toggle";
import { Guide, HELP_SLOT } from "@/components/guide";
import { useOften } from "./use-often";
import { UserMenu, type MenuUser } from "./user-menu";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { AskPanel } from "@/components/ds/layout/ask-panel";
import { ClientPicker } from "@/components/ds/layout/client-picker";
import { ClientTabs } from "@/components/ds/layout/client-tabs";
import { FleetPicker } from "@/components/ds/layout/fleet-picker";
import { GlobalSearch } from "@/components/ds/layout/global-search";
import { LocationSharing, PwaRegister } from "@/app/(tech)/field-runtime";
import { AppInstall } from "@/components/ds/layout/app-install";
import { WaitingVisits } from "@/components/ds/layout/waiting-visits";
import { LiveUpdates } from "@/components/ds/layout/live-updates";
import { BackToOffice } from "@/components/ds/layout/view-switch";
import { APP_NAME } from "@/lib/app-name";
import { CLIENTS_PAGE } from "@/lib/ds/client-tabs";
import type { Design } from "@/lib/ds/design";
import type { DsShell } from "@/lib/ds/shell";
import { WidgetFrame } from "@/components/overview/screen-widgets";
import { mayDo } from "@/lib/guide-rights";
import { menuOf, menuOfClient, ndTabOf, tabOnScreen, widgetsFor } from "@/lib/menu";
import { ExcelLink } from "@/components/overview/excel-link";
import { exportFor } from "@/lib/page-export";

/**
 * The one frame for the whole app, DriveSense service included: a top bar, the modules
 * under it, and on the left the menu of the open module.
 * For people with DriveSense access the top bar also carries its client and fleet pickers, plate search, Live and Ask
 * (on every page); on a phone, DriveSense pages get their bottom bar. Technicians get none of those extras.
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
  const office = hasDsMenu && !ds.field;
  const whole = useMemo(() => menuOf(user, ds), [user, ds]);
  const ndTab = useMemo(() => ndTabOf(whole, ds), [whole, ds]);
  // ND has a tab of its own, next to the clients.
  const tabs = useMemo(() => [...(ds?.clients ?? []), ...(ndTab ? [ndTab] : [])], [ds, ndTab]);
  const openTab = tabOnScreen(ndTab, ds?.customerId ?? "", pathname);
  const clientTabs = office && (tabs.length > 1 || ds.addsClients);
  // The Clients page belongs to no client, so nothing of the last one is shown around it.
  const onClients = clientTabs && pathname === CLIENTS_PAGE;
  const tools = office && !onClients;
  const menu = useMemo(() => menuOfClient(whole, ds, pathname), [whole, ds, pathname]);
  const modules = onClients ? [] : menu;
  // Client people and the office get tasks for the screens in their own menu.
  const hrefs = useMemo(() => menu.flatMap((m) => m.pages.flatMap((p) => p.tabs.map((t) => t.href))), [menu]);
  const often = useOften(menu, pathname, ds?.userId ?? user.email);
  const may = useMemo(() => mayDo(user, ds), [user, ds]);
  const excel = exportFor(user, ds, menu, pathname);
  const frame = useMemo(
    () => ({ menu, on: widgetsFor(user, ds), scope: [user.email, ds?.customerId, ...(ds?.fleet ?? [])].join("|"), excel: excel?.inPage ? pathname : undefined }),
    [menu, user, ds, excel, pathname],
  );


  return (
    <div className="flex h-svh overflow-hidden">
      <LoadingBar />
      <PwaRegister />
      {ds && <AppInstall />}
      <Sheet open={mobileOpen} onOpenChange={setMobileOpen}>
        <SheetContent side="left" className="w-72 gap-0 p-0">
          <SheetHeader>
            <SheetTitle>{APP_NAME}</SheetTitle>
          </SheetHeader>
          <PhoneMenu key={String(onClients)} menu={modules} pathname={pathname} onNavigate={() => setMobileOpen(false)} />
        </SheetContent>
      </Sheet>
      <div className="flex h-svh min-w-0 flex-1 flex-col">
        {clientTabs && (
          <ClientTabs
            clients={tabs}
            customerId={openTab}
            userId={ds.userId}
            home={ds.home}
            onClients={onClients}
            addHref={ds.addsClients && ds.nav.some((n) => n.key === "admin") ? `${CLIENTS_PAGE}?add=1` : undefined}
          />
        )}
        {/* On a phone the fleet box and the search get a line of their own, so nothing is squeezed or overlaps. */}
        <header className="bg-background z-20 flex min-h-14 shrink-0 flex-wrap items-center gap-2 border-b px-4 py-2 md:h-14 md:flex-nowrap md:py-0">
          <Button
            variant="ghost"
            size="icon"
            className={onClients ? "hidden" : "md:hidden"}
            aria-label="Open menu"
            onClick={() => setMobileOpen(true)}
          >
            <Menu className="size-5" />
          </Button>
          <Link href={onClients ? CLIENTS_PAGE : (menu[0]?.pages[0].tabs[0].href ?? "/account")} className="mr-2 hidden shrink-0 items-center gap-2 md:flex">
            <Logo className="size-8 rounded-md text-sm" />
            <span className="ds-num hidden font-semibold lg:inline">{APP_NAME}</span>
          </Link>
          {/* These shrink on narrow screens so the right-hand buttons always fit. */}
          <div className={`flex min-w-0 flex-1 items-center gap-2 ${tools ? "md:flex-initial" : ""}`}>
            {onClients ? (
              <span className="text-sm font-medium md:hidden">{APP_NAME}</span>
            ) : ds && tabs.length > 1 ? (
              <ClientPicker clients={tabs} customerId={openTab} home={ds.home} phone={clientTabs} />
            ) : (
              <div className="text-muted-foreground min-w-0 shrink truncate text-sm">
                {ds
                  ? (ds.clients.find((c) => c.id === ds.customerId)?.name ?? user.companyName)
                  : (user.companyName ?? `${APP_NAME} platform`)}
              </div>
            )}
          </div>
          {/* A fleet still ticked hides vehicles, so then the box stays for technicians too. */}
          {(tools || (!!ds?.fleet.length && !onClients)) && (
            <div className="order-last flex min-w-0 basis-full items-center gap-2 md:order-none md:flex-1 md:basis-0">
              {/* ND has its own plants and does not follow the fleet box. */}
              {openTab !== ndTab?.id && (ds.fleets.length > 1 || (ds.fleets[0]?.types.length ?? 0) > 1) && (
                <FleetPicker key={ds.customerId} tree={ds.fleets} picked={ds.fleet} />
              )}
              {tools && (
                <div className="min-w-24 flex-1 transition-[max-width] duration-300 ease-out motion-reduce:transition-none md:max-w-56 md:focus-within:max-w-96">
                  <GlobalSearch often={often} />
                </div>
              )}
            </div>
          )}
          <div className="flex shrink-0 items-center gap-1">
            {ds?.view === "tech" && <BackToOffice />}
            {tools && <LiveUpdates />}
            {tools && <AskPanel />}
            {ds?.sharesPlace && <LocationSharing />}
            <Guide hrefs={hrefs} may={may} menu={menu} person={ds?.userId ?? user.email} />
            <NotificationBell />
            <ThemeToggle />
            <SettingsGear menu={menu} pathname={pathname} />
            <UserMenu user={user} design={design} help={!!ds} view={ds?.view} />
          </div>
        </header>
        {modules.length > 0 && <ModuleBar menu={modules} pathname={pathname} phone={user.role === "GATE_STAFF"} />}
        {ds?.canCreate && <WaitingVisits owner={ds.userId} customer={ds.customerId} field={ds.field} />}
        <div className="flex min-h-0 flex-1 overflow-hidden">
          <SideMenu menu={modules} pathname={pathname} />
          <main className={`min-w-0 flex-1 overflow-y-auto p-4 md:p-6 ${onDs && hasDsMenu ? "pb-24" : ""}`}>
            <PageTabs menu={modules} pathname={pathname} />
            <BackBar menu={modules} pathname={pathname} />
            {excel && !excel.inPage && (
              // Next to the page's own title, without a line of its own.
              <div className="relative float-right mb-2 ml-3">
                <ExcelLink page={pathname} />
              </div>
            )}
            <WidgetFrame value={frame}>{children}</WidgetFrame>
            <KeepPlace />
          </main>
          {/* The Help column goes here (components/guide.tsx). */}
          <div id={HELP_SLOT} className="contents" />
        </div>
        {onDs && hasDsMenu && !onClients && <MobileNav ds={ds} />}
      </div>
    </div>
  );
}

/** DriveSense phone bottom bar (old portal: #mobNav): Home, Fleet, New, Service, Install. Hidden pages are left out. */
function MobileNav({ ds }: { ds: DsShell }) {
  const pathname = usePathname();
  const allowed = new Set(ds.nav.map((n) => n.key));
  const items = [
    { href: ds.home, label: ds.field ? "My work" : "Home", icon: Home, show: true },
    { href: "/ds/ask", label: "Ask", icon: Plus, show: ds.customer, primary: true },
    { href: "/ds/fleet", label: "Fleet", icon: Truck, show: allowed.has("fleet") },
    { href: "/ds/visit", label: "Log visit", icon: Plus, show: ds.canCreate && !ds.customer, primary: true },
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
            className={`flex flex-1 flex-col items-center gap-0.5 py-2 text-xs ${on ? "text-primary font-medium" : "text-muted-foreground"}`}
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
