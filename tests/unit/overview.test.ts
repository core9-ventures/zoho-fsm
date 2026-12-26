import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { menuOf } from "@/lib/menu";
import { MODULES, placeOf } from "@/lib/modules";
import type { AppRole } from "@/lib/roles";
import { lastDays, perDay, tally, top } from "@/modules/overview/overview.time";

const person = (role: AppRole) => ({ role, customRoleId: null, permissions: [] });
const nav = (...keys: string[]) => keys.map((key) => ({ key, href: `/ds/${key}`, label: key, icon: "fleet" as const }));
const hrefs = (menu: ReturnType<typeof menuOf>) => menu.flatMap((m) => m.pages.flatMap((p) => p.tabs.map((t) => t.href)));
const dashboards = (menu: ReturnType<typeof menuOf>) => hrefs(menu).filter((h) => h.startsWith("/overview"));

describe("module dashboards in the menu", () => {
  const admin = menuOf(person("ADMIN"), { nav: nav("dashboard", "fleet", "service", "pictures", "devices", "inventory", "invoicing", "reports", "activity", "users", "admin"), canCreate: true, view: "admin" });

  it("gives an admin one for every module and every keyed page", () => {
    const keyed = MODULES.flatMap((m) => m.pages.filter((p) => p.key).map((p) => `/overview/${m.key}/${p.key}`));
    const whole = ["work", "vehicles", "tower", "devices", "nd", "billing", "settings"].map((k) => `/overview/${k}`);
    expect(dashboards(admin).sort()).toEqual([...keyed, ...whole].sort());
  });

  it("opens a page on its dashboard and keeps its other tabs", () => {
    const jobs = admin.find((m) => m.key === "work")!.pages.find((p) => p.key === "jobs")!;
    expect(jobs.tabs.slice(0, 2).map((t) => t.href)).toEqual(["/overview/work/jobs", "/work-orders"]);
  });

  it("finds the module page and the sub-module page by address", () => {
    expect(placeOf(admin, "/overview/work")?.page.label).toBe("Overview");
    expect(placeOf(admin, "/overview/work/jobs")?.page.key).toBe("jobs");
    expect(placeOf(admin, "/work-orders/abc")?.tab.href).toBe("/work-orders");
  });

  it("gives none to technicians, gate staff, field staff and the Tech view", () => {
    expect(dashboards(menuOf(person("TECHNICIAN"), null))).toEqual([]);
    expect(dashboards(menuOf(person("GATE_STAFF"), null))).toEqual([]);
    expect(dashboards(menuOf(person("STANDARD_USER"), { nav: nav("field", "fleet"), canCreate: true, view: null }))).toEqual([]);
    expect(dashboards(menuOf(person("ADMIN"), { nav: nav("field", "fleet"), canCreate: true, view: "tech" }))).toEqual([]);
  });

  it("gives a viewer only the pages of their own menu", () => {
    const menu = menuOf(person("VIEWER"), { nav: nav("dashboard", "fleet", "reports"), canCreate: false, view: null });
    // One keyed page in a module: no separate module overview.
    expect(dashboards(menu)).toEqual(["/overview/vehicles/register", "/overview/billing/reports"]);
  });

  it("follows the permissions of a custom role", () => {
    const menu = menuOf({ role: "DISPATCHER", customRoleId: "r", permissions: ["tower:view"] }, null);
    expect(dashboards(menu)).toEqual(["/overview/tower", "/overview/tower/health", "/overview/tower/safety"]);
  });
});

describe("dashboard helpers", () => {
  it("lists days up to today and counts empty days as zero", () => {
    const days = lastDays("2026-03-01", 3);
    expect(days).toEqual(["2026-02-27", "2026-02-28", "2026-03-01"]);
    expect(perDay(["2026-02-28", "2026-02-28", "2025-01-01"], days).map((d) => d.value)).toEqual([0, 2, 0]);
  });

  it("puts the small ones under Other without losing any", () => {
    const rows = top(Array.from({ length: 10 }, (_, i) => ({ label: `n${i}`, value: i + 1 })), 4);
    expect(rows.map((r) => r.label)).toEqual(["n9", "n8", "n7", "Other"]);
    expect(rows.reduce((s, r) => s + r.value, 0)).toBe(55);
  });

  it("names empty values", () => {
    expect(tally(["a", "", null, "a"], (x) => x)).toEqual([
      { label: "a", value: 2 },
      { label: "Not recorded", value: 2 },
    ]);
  });
});
