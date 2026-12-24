"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { ChevronDown, PanelLeftClose, PanelLeftOpen, Wrench, type LucideIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { NAV_ICONS } from "./nav-icons";
import { Button } from "@/components/ui/button";
import { NAV_ICONS as DS_NAV_ICONS } from "@/components/ds/layout/nav-icons";
import { ViewSwitch } from "@/components/ds/layout/view-switch";
import { navFor } from "@/lib/nav";
import { hasPermission, permissionForPage, type AppPermission } from "@/lib/permissions";
import type { AppRole } from "@/lib/roles";
import type { DsShell } from "@/lib/ds/shell";
import { cn } from "@/lib/utils";

const STORAGE_KEY = "fieldserve.sidebar.collapsed";
/** Menu groups the person has closed (their sub-menus hidden), remembered in this browser. */
const GROUPS_KEY = "fieldserve.sidebar.closedGroups";
const DS_GROUP = "DriveSense";

type Link_ = { href: string; label: string; Icon: LucideIcon };

export function AppSidebar({
  role,
  customRoleId,
  permissions,
  ds = null,
  mobileOpen,
  onNavigate,
}: {
  role: AppRole;
  customRoleId: string | null;
  permissions: AppPermission[];
  /** DriveSense service: its pages become the DriveSense group's sub-menu. */
  ds?: DsShell | null;
  mobileOpen: boolean;
  onNavigate: () => void;
}) {
  const pathname = usePathname();
  const [collapsed, setCollapsed] = useState(false);
  const [closed, setClosed] = useState<string[]>([]);

  useEffect(() => {
    try {
      setCollapsed(localStorage.getItem(STORAGE_KEY) === "1");
      const saved = JSON.parse(localStorage.getItem(GROUPS_KEY) ?? "[]");
      if (Array.isArray(saved)) setClosed(saved.filter((g): g is string => typeof g === "string"));
    } catch {
      /* storage unavailable: keep expanded */
    }
  }, []);

  const toggle = () => {
    setCollapsed((c) => {
      try {
        localStorage.setItem(STORAGE_KEY, c ? "0" : "1");
      } catch {
        /* ignore */
      }
      return !c;
    });
  };

  const toggleGroup = (group: string) => {
    setClosed((list) => {
      const next = list.includes(group) ? list.filter((g) => g !== group) : [...list, group];
      try {
        localStorage.setItem(GROUPS_KEY, JSON.stringify(next));
      } catch {
        /* ignore */
      }
      return next;
    });
  };

  const visibleNav = navFor(role).filter((item) => {
    if (!customRoleId) return true;
    if (item.href === "/roles") return false;
    const permission = permissionForPage(item.href);
    return !!permission && hasPermission(permissions, permission);
  });
  const groups = visibleNav.reduce<Record<string, Link_[]>>((acc, item) => {
    // DriveSense: one link per DriveSense page (ds-job's menu) instead of the single "DriveSense service" entry.
    if (item.group === DS_GROUP && ds && ds.nav.length) {
      acc[DS_GROUP] ??= ds.nav.map((n) => ({ href: n.href, label: n.label, Icon: DS_NAV_ICONS[n.icon] }));
      return acc;
    }
    (acc[item.group] ??= []).push({ href: item.href, label: item.label, Icon: NAV_ICONS[item.icon] });
    return acc;
  }, {});
  const isActive = (href: string) => pathname === href || pathname.startsWith(`${href}/`);

  return (
    <aside
      className={cn(
        "bg-sidebar text-sidebar-foreground border-sidebar-border fixed inset-y-0 left-0 z-40 flex flex-col border-r transition-[width,transform] duration-200 md:static md:translate-x-0",
        collapsed ? "md:w-16" : "md:w-64",
        mobileOpen ? "w-64 translate-x-0" : "w-64 -translate-x-full",
      )}
    >
      <div className="flex h-14 items-center gap-2 px-4">
        <div className="bg-sidebar-primary text-sidebar-primary-foreground flex size-8 shrink-0 items-center justify-center rounded-md">
          <Wrench className="size-4" />
        </div>
        {!collapsed && <span className="font-semibold">FieldServe</span>}
      </div>

      {/* On a phone the DriveSense Tech/Admin switch is here, as the top bar has no room for it. */}
      {ds?.view && ds.nav.length > 0 && (
        <div className="px-3 pb-2 lg:hidden">
          <ViewSwitch view={ds.view} />
        </div>
      )}

      <nav
        className="flex-1 [scrollbar-width:none] space-y-3 overflow-y-auto px-2 py-2 [&::-webkit-scrollbar]:hidden"
        aria-label="Main"
      >
        {Object.entries(groups).map(([group, items]) => {
          // A closed group still shows the page you are on; with the sidebar collapsed to icons every item shows.
          const open = collapsed || !closed.includes(group);
          const shown = open ? items : items.filter((i) => isActive(i.href));
          return (
            <div key={group} className="space-y-1">
              {!collapsed && (
                <button
                  type="button"
                  onClick={() => toggleGroup(group)}
                  aria-expanded={open}
                  className="text-muted-foreground hover:text-foreground flex w-full items-center justify-between rounded-md px-2 py-0.5 text-xs font-medium tracking-wide uppercase"
                >
                  {group}
                  <ChevronDown className={cn("size-3.5 transition-transform", !open && "-rotate-90")} />
                </button>
              )}
              {shown.map(({ href, label, Icon }) => {
                const active = isActive(href);
                return (
                  <Link
                    key={href}
                    href={href}
                    onClick={onNavigate}
                    title={collapsed ? label : undefined}
                    aria-current={active ? "page" : undefined}
                    className={cn(
                      "hover:bg-sidebar-accent hover:text-sidebar-accent-foreground flex items-center gap-3 rounded-md px-2 py-2 text-sm",
                      active && "bg-sidebar-accent text-sidebar-accent-foreground font-medium",
                      collapsed && "md:justify-center",
                    )}
                  >
                    <Icon className="size-4 shrink-0" />
                    <span className={cn(collapsed && "md:hidden")}>{label}</span>
                  </Link>
                );
              })}
            </div>
          );
        })}
      </nav>

      <div className="hidden border-t p-2 md:block">
        <Button variant="ghost" size="sm" className="w-full justify-start gap-3" onClick={toggle}>
          {collapsed ? <PanelLeftOpen className="size-4" /> : <PanelLeftClose className="size-4" />}
          {!collapsed && "Collapse"}
        </Button>
      </div>
    </aside>
  );
}
