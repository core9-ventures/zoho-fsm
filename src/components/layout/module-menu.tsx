"use client";

import Link from "next/link";
import {
  ChevronDown,
  ClipboardList,
  Cpu,
  LayoutDashboard,
  RadioTower,
  Receipt,
  Route,
  Settings,
  Truck,
  type LucideIcon,
} from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { placeOf, type MenuModule, type ModuleIcon } from "@/lib/modules";
import { cn } from "@/lib/utils";

const ICONS: Record<ModuleIcon, LucideIcon> = {
  dashboard: LayoutDashboard,
  work: ClipboardList,
  vehicles: Truck,
  tower: RadioTower,
  devices: Cpu,
  nd: Route,
  billing: Receipt,
  settings: Settings,
};

const moduleClass = (on: boolean) =>
  cn(
    "flex h-9 shrink-0 items-center gap-2 rounded-lg px-3 text-sm font-medium whitespace-nowrap transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring",
    on ? "bg-accent text-accent-foreground" : "text-muted-foreground hover:bg-accent hover:text-accent-foreground",
  );

/** The modules across the top (computer and tablet). A module with one page is a plain link. */
export function ModuleBar({ menu, pathname }: { menu: MenuModule[]; pathname: string }) {
  const here = placeOf(menu, pathname);
  return (
    <nav aria-label="Main" className="bg-background hidden shrink-0 gap-1 overflow-x-auto border-b px-4 py-1.5 md:flex">
      {menu.map((m) => {
        const Icon = ICONS[m.icon];
        const on = here?.module.key === m.key;
        if (m.pages.length === 1)
          return (
            <Link key={m.key} href={m.pages[0].tabs[0].href} aria-current={on ? "page" : undefined} data-module-on={on} className={moduleClass(on)}>
              <Icon className="size-4" />
              {m.label}
            </Link>
          );
        return (
          <DropdownMenu key={m.key} modal={false}>
            <DropdownMenuTrigger data-module-on={on} className={moduleClass(on)}>
              <Icon className="size-4" />
              {m.label}
              <ChevronDown className="size-3.5 opacity-60" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="w-80 p-1.5">
              {m.pages.map((p) => (
                <DropdownMenuItem key={p.label} asChild>
                  <Link
                    href={p.tabs[0].href}
                    aria-current={on && here?.page.label === p.label ? "page" : undefined}
                    className={cn(
                      "flex cursor-pointer flex-col items-start gap-0.5 rounded-md px-3 py-2",
                      on && here?.page.label === p.label && "bg-accent",
                    )}
                  >
                    <span className="text-sm font-medium">{p.label}</span>
                    <span className="text-muted-foreground text-xs">{p.hint}</span>
                  </Link>
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        );
      })}
    </nav>
  );
}

/** The tabs of the page you are on (left out when it has only one). */
export function PageTabs({ menu, pathname }: { menu: MenuModule[]; pathname: string }) {
  const here = placeOf(menu, pathname);
  if (!here || here.page.tabs.length < 2) return null;
  return (
    <nav aria-label={`${here.page.label} tabs`} className="mb-5 flex gap-1 overflow-x-auto overflow-y-hidden border-b">
      {here.page.tabs.map((t) => {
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

/** The same modules and pages in one list, for the phone menu. */
export function PhoneMenu({ menu, pathname, onNavigate }: { menu: MenuModule[]; pathname: string; onNavigate: () => void }) {
  const here = placeOf(menu, pathname);
  return (
    <nav aria-label="Main" className="space-y-4 overflow-y-auto px-3 pb-6">
      {menu.map((m) => {
        const Icon = ICONS[m.icon];
        return (
          <div key={m.key}>
            <p className="text-muted-foreground flex items-center gap-2 px-2 pb-1 text-xs font-medium">
              <Icon className="size-3.5" />
              {m.label}
            </p>
            {m.pages.map((p) => {
              const on = here?.module.key === m.key && here.page.label === p.label;
              return (
                <Link
                  key={p.label}
                  href={p.tabs[0].href}
                  onClick={onNavigate}
                  aria-current={on ? "page" : undefined}
                  className={cn("block rounded-md px-2 py-2 text-sm", on ? "bg-accent font-medium" : "hover:bg-accent")}
                >
                  {p.label}
                </Link>
              );
            })}
          </div>
        );
      })}
    </nav>
  );
}
