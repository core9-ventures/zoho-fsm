"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import {
  Bell, BellOff, Boxes, Building2, CalendarRange, Camera, ChartColumn, ChevronDown, CircleCheck, CirclePause, ClipboardCheck, ClipboardList, ClipboardPen, Contact, Cpu, FileInput,
  FilePen, FileText, Gauge, HeartPulse, History, House, Images, Inbox, KeyRound, LayoutGrid, ListChecks, Map as MapIcon, MapPin, MessagesSquare, Package, PackageOpen,
  PanelLeftClose, PanelLeftOpen, Plug, Plus, RadioTower, Receipt, Repeat, Route, Settings, ShieldAlert, Smartphone, SlidersHorizontal, Tag, TrendingUp, Truck, Undo2, UserCheck,
  Users, Video, Wrench, Zap, type LucideIcon,
} from "lucide-react";
import { HoverCard } from "radix-ui";
import { SwapIcon } from "@/components/swap-icon";
import { Button } from "@/components/ui/button";
import { openEntry, placeOf, type MenuModule, type ModuleIcon } from "@/lib/modules";
import { cn } from "@/lib/utils";

const ICONS: Record<ModuleIcon, LucideIcon> = {
  home: House,
  work: CalendarRange,
  installations: Zap,
  team: Users,
  vehicles: Truck,
  tower: RadioTower,
  devices: Cpu,
  nd: Route,
  inspect: ClipboardCheck,
  recovery: Undo2,
  chat: MessagesSquare,
  billing: Receipt,
  settings: Settings,
};

/** The sign of each screen, also when the side menu is folded. */
const SCREEN_ICONS: Record<string, LucideIcon> = {
  "/home": ListChecks,
  "/dashboard": ChartColumn,
  "/ds/dashboard": Gauge,
  "/tower/health": HeartPulse,
  "/tower/live": Video,
  "/tower/shifts": Users,
  "/tower/safety": ShieldAlert,
  "/tower/trends": TrendingUp,
  "/nd/home": ListChecks,
  "/nd/tamper": Bell,
  "/nd/tamper?tab=zero": BellOff,
  "/nd/tamper?tab=trips": Route,
  "/nd/entries": ClipboardCheck,
  "/nd/redo": Wrench,
  "/nd/redo?tab=removal": PackageOpen,
  "/nd/redo?tab=idle": CirclePause,
  "/nd/redo?tab=devices": Cpu,
  "/nd/redo?tab=history": History,
  "/nd/chat": MessagesSquare,
  "/nd/sites": MapPin,
  "/nd/settings": SlidersHorizontal,
  "/work-orders": ClipboardList,
  "/requests": Inbox,
  "/dispatch": LayoutGrid,
  "/live-map": MapIcon,
  "/attendance": UserCheck,
  "/attendance/places": Building2,
  "/attendance/team": SlidersHorizontal,
  "/live-map/jobs": MapPin,
  "/maintenance": Repeat,
  "/my-jobs": UserCheck,
  "/ds/field": UserCheck,
  "/ds/visit": ClipboardPen,
  "/ds/records/paste": FileInput,
  "/ds/ask": Plus,
  "/ds/service": Wrench,
  "/installations": Zap,
  "/installations/drivesense": Building2,
  "/installations?status=IN_APPROVAL": ListChecks,
  "/installations?status=ON_HOLD": CirclePause,
  "/installations/photo-changes": Images,
  "/ds/installation": CircleCheck,
  "/ds/pictures": Camera,
  "/ds/devices": Cpu,
  "/ds/inventory": Package,
  "/devices": Boxes,
  "/ds/fleet": Truck,
  "/assets": PackageOpen,
  "/customers": Contact,
  "/ds/invoicing": Receipt,
  "/estimates": FilePen,
  "/invoices": FileText,
  "/catalog": Tag,
  "/ds/reports": Gauge,
  "/reports": ChartColumn,
  "/ds/activity": History,
  "/users": Users,
  "/roles": KeyRound,
  "/ds/users": UserCheck,
  "/ds/admin": Plug,
  "/settings": Building2,
  "/settings/live": CirclePause,
  "/checklists": ListChecks,
  "/companies": Building2,
  "/mobile-app": Smartphone,
};
/** A page this list does not know, such as one made for a single client. */
const iconOf = (href: string) => SCREEN_ICONS[href] ?? FileText;

const homeOf = (m: MenuModule) => m.pages[0].tabs[0].href;

/** One module in the bar. Pointing at it, or reaching it with the keyboard, names the screens inside. */
function ModuleButton({ module: m, on, pathname }: { module: MenuModule; on: boolean; pathname: string }) {
  const [shown, setShown] = useState(false);
  const Icon = ICONS[m.icon];
  const screens = m.pages.flatMap((p) => p.tabs).length;
  const close = () => setShown(false);
  const button = (
    <Link
      href={homeOf(m)}
      onClick={close}
      aria-current={on ? "true" : undefined}
      data-module-on={on}
      className={cn(
        "focus-visible:ring-ring flex h-9 shrink-0 items-center gap-2 rounded-lg px-3 text-sm font-medium whitespace-nowrap transition-colors outline-none focus-visible:ring-2",
        on ? "bg-accent text-accent-foreground" : "text-muted-foreground hover:bg-accent hover:text-accent-foreground",
      )}
    >
      <Icon className="size-4" />
      {m.label}
    </Link>
  );
  if (screens < 2) return button;
  return (
    <HoverCard.Root open={shown} onOpenChange={setShown} openDelay={150} closeDelay={150}>
      <HoverCard.Trigger asChild>{button}</HoverCard.Trigger>
      <HoverCard.Portal>
        <HoverCard.Content
          align="start"
          sideOffset={6}
          collisionPadding={12}
          className={cn(
            "bg-popover text-popover-foreground motion-safe:data-[state=open]:animate-in motion-safe:data-[state=open]:fade-in-0 motion-safe:data-[state=open]:zoom-in-95 z-50 max-h-(--radix-hover-card-content-available-height) origin-(--radix-hover-card-content-transform-origin) overflow-y-auto rounded-xl border p-3 shadow-lg",
            screens > 8 ? "w-[34rem]" : "w-72",
          )}
        >
          {m.hint && <p className="text-muted-foreground px-3 pb-2 text-xs">{m.hint}</p>}
          <div className={cn(screens > 8 && "columns-2 gap-3 *:break-inside-avoid")}>
            <ModuleScreens module={m} pathname={pathname} onNavigate={close} />
          </div>
        </HoverCard.Content>
      </HoverCard.Portal>
    </HoverCard.Root>
  );
}

/** The modules across the top (computer and tablet; also on a phone with `phone`, for a menu of two). Each opens on its first screen; its own menu is on the left. Settings is the gear. */
export function ModuleBar({ menu, pathname, phone }: { menu: MenuModule[]; pathname: string; phone?: boolean }) {
  const here = placeOf(menu, pathname);
  return (
    <nav
      aria-label="Modules"
      className={cn("bg-background shrink-0 gap-1 overflow-x-auto border-b px-4 py-1.5 md:flex-wrap", phone ? "flex" : "hidden md:flex")}
    >
      {menu.filter((m) => m.key !== "settings").map((m) => (
        <ModuleButton key={m.key} module={m} on={here?.module.key === m.key} pathname={pathname} />
      ))}
    </nav>
  );
}

/** Settings, as a gear next to the account menu (computer and tablet). */
export function SettingsGear({ menu, pathname }: { menu: MenuModule[]; pathname: string }) {
  const settings = menu.find((m) => m.key === "settings");
  if (!settings) return null;
  const on = placeOf(menu, pathname)?.module.key === "settings";
  return (
    <Button asChild variant="ghost" size="icon" className={cn("hidden md:inline-flex", on && "bg-accent text-accent-foreground")}>
      <Link href={homeOf(settings)} aria-label="Settings" title="Settings" aria-current={on ? "true" : undefined}>
        <Settings className="size-4" />
      </Link>
    </Button>
  );
}

/**
 * The screens of one module, each with its own sign and what it is for. A page with several tabs is a section that folds
 * on its own. `rail`: small, the name under the sign.
 */
function ModuleScreens({
  module: m,
  pathname,
  rail,
  onNavigate,
}: {
  module: MenuModule;
  pathname: string;
  rail?: boolean;
  onNavigate?: () => void;
}) {
  const current = openEntry(m, pathname, useSearchParams());
  const link = (label: string, href: string, hint?: string) => {
    const Icon = iconOf(href);
    return (
      <Link
        key={href}
        href={href}
        title={rail ? hint : undefined}
        onClick={onNavigate}
        aria-current={current === href ? "page" : undefined}
        className={cn(
          "focus-visible:ring-ring flex rounded-md text-sm transition-colors outline-none focus-visible:ring-2",
          rail ? "w-[4.75rem] flex-col items-center gap-1 px-1 py-2 text-center" : "items-start gap-2.5 px-3 py-2",
          current === href
            ? "bg-sidebar-accent text-sidebar-accent-foreground font-medium"
            : "hover:bg-sidebar-accent hover:text-sidebar-accent-foreground",
        )}
      >
        <Icon aria-hidden className={cn("size-4 shrink-0", !rail && "mt-0.5", current === href ? "text-primary" : "opacity-70")} />
        {rail ? (
          <span className="text-xs leading-tight">{label}</span>
        ) : (
          <span className="min-w-0">
            <span className="block">{label}</span>
            {hint && <span className="block text-xs font-normal opacity-60">{hint}</span>}
          </span>
        )}
      </Link>
    );
  };
  return m.pages.map((p) => {
    if (p.tabs.length === 1) return link(p.label, p.tabs[0].href, p.hint);
    const links = p.tabs.map((t) => link(t.label, t.href));
    if (rail) return <div key={p.label} className="space-y-0.5 border-t pt-1 first:border-t-0 first:pt-0">{links}</div>;
    if (m.pages.length === 1) return <div key={p.label}>{links}</div>;
    return (
      <details key={p.label} open className="group/section pt-1">
        <summary
          title={p.hint}
          className="focus-visible:ring-ring flex cursor-pointer list-none items-center justify-between gap-2 rounded-md px-3 py-1.5 text-xs font-medium opacity-70 outline-none hover:opacity-100 focus-visible:ring-2 [&::-webkit-details-marker]:hidden"
        >
          {p.label}
          <ChevronDown aria-hidden className="size-3.5 -rotate-90 transition-transform group-open/section:rotate-0" />
        </summary>
        {links}
      </details>
    );
  });
}

const CLOSED = "fieldserve.menu.closed";

/** The open module's own menu, on the left (computer and tablet). It stays while the page scrolls, and folds to a narrow strip for more room. */
export function SideMenu({ menu, pathname }: { menu: MenuModule[]; pathname: string }) {
  const [closed, setClosed] = useState(false);
  useEffect(() => {
    try {
      setClosed(localStorage.getItem(CLOSED) === "1");
    } catch {
      /* storage unavailable: keep it open */
    }
  }, []);
  const toggle = () => {
    setClosed(!closed);
    try {
      localStorage.setItem(CLOSED, closed ? "0" : "1");
    } catch {
      /* ignore */
    }
  };
  const open = placeOf(menu, pathname)?.module;
  if (!open || open.pages.flatMap((p) => p.tabs).length < 2) return null;
  const button = (
    <button
      type="button"
      aria-expanded={!closed}
      aria-label={closed ? `Open the ${open.label} menu` : "Fold this menu"}
      title={closed ? "Open the menu" : "Fold the menu"}
      onClick={toggle}
      className="hover:bg-sidebar-accent focus-visible:ring-ring shrink-0 rounded-md p-1.5 outline-none focus-visible:ring-2"
    >
      <SwapIcon on={closed}>
        <PanelLeftClose className="size-4" />
        <PanelLeftOpen className="size-4" />
      </SwapIcon>
    </button>
  );
  return (
    <aside
      data-side-menu
      className={cn(
        "bg-sidebar text-sidebar-foreground border-sidebar-border hidden shrink-0 flex-col border-r md:flex",
        closed ? "w-[5.5rem]" : "w-60",
      )}
    >
      <div className={cn("flex shrink-0 items-start gap-2 py-3", closed ? "justify-center" : "justify-between pr-2 pl-5")}>
        {!closed && (
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold">{open.label}</p>
            {open.hint && <p className="text-xs opacity-60">{open.hint}</p>}
          </div>
        )}
        {button}
      </div>
      <nav
        key={open.key}
        aria-label={open.label}
        className={cn("min-h-0 flex-1 [scrollbar-width:thin] space-y-0.5 overflow-y-auto pb-4", closed ? "flex flex-col items-center" : "px-2")}
      >
        <ModuleScreens module={open} pathname={pathname} rail={closed} />
      </nav>
    </aside>
  );
}

/** The tabs of the page you are on, for a phone: on a wider screen the menu on the left lists them. */
export function PageTabs({ menu, pathname }: { menu: MenuModule[]; pathname: string }) {
  const here = placeOf(menu, pathname);
  // Lists of one page ("?tab=") have their own tabs on that page.
  const tabs = here?.page.tabs.filter((t) => !t.href.includes("?")) ?? [];
  if (!here || tabs.length < 2) return null;
  return (
    <nav
      aria-label={`${here.page.label} tabs`}
      className="mb-5 flex gap-1 overflow-x-auto overflow-y-hidden border-b md:hidden"
    >
      {tabs.map((t) => {
        const on = t.href === here.tab.href;
        return (
          <Link
            key={t.href}
            href={t.href}
            aria-current={on ? "page" : undefined}
            className={cn(
              "-mb-px border-b-2 px-3 py-2 text-sm font-medium whitespace-nowrap transition-colors",
              on ? "border-primary text-foreground" : "text-muted-foreground hover:text-foreground border-transparent",
            )}
          >
            {t.label}
          </Link>
        );
      })}
    </nav>
  );
}

/** The same modules for the phone menu: the open one shows its screens, another opens on a tap. */
export function PhoneMenu({
  menu,
  pathname,
  onNavigate,
}: {
  menu: MenuModule[];
  pathname: string;
  onNavigate: () => void;
}) {
  const [open, setOpen] = useState(placeOf(menu, pathname)?.module.key);
  return (
    <nav aria-label="Main" className="space-y-1 overflow-y-auto px-3 pb-6">
      {menu.map((m) => {
        const Icon = ICONS[m.icon];
        const shown = open === m.key;
        return (
          <div key={m.key}>
            <button
              type="button"
              aria-expanded={shown}
              onClick={() => setOpen(shown ? undefined : m.key)}
              className="hover:bg-accent flex w-full items-center gap-3 rounded-md px-2 py-2.5 text-left text-sm font-medium"
            >
              <Icon className="size-4" />
              <span className="flex-1">{m.label}</span>
              <ChevronDown className={cn("size-4 opacity-60 transition-transform", !shown && "-rotate-90")} />
            </button>
            {shown && (
              <div className="ml-4 border-l pb-2 pl-2">
                <ModuleScreens module={m} pathname={pathname} onNavigate={onNavigate} />
              </div>
            )}
          </div>
        );
      })}
    </nav>
  );
}
