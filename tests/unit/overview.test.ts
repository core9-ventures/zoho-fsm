import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { menuOf, widgetsFor } from "@/lib/menu";
import { MODULES, placeOf } from "@/lib/modules";
import type { AppRole } from "@/lib/roles";
import { DASH_KEYS } from "@/modules/overview";
import { lastDays, perDay, tally, top } from "@/modules/overview/overview.time";

const person = (role: AppRole) => ({ role, customRoleId: null, permissions: [] });
const nav = (...keys: string[]) => keys.map((key) => ({ key, href: `/ds/${key}`, label: key, icon: "fleet" as const }));
const hrefs = (menu: ReturnType<typeof menuOf>) => menu.flatMap((m) => m.pages.flatMap((p) => p.tabs.map((t) => t.href)));

describe("counters and charts on the screens", () => {
  const admin = menuOf(person("ADMIN"), { nav: nav("dashboard", "fleet", "service", "pictures", "devices", "inventory", "invoicing", "reports", "activity", "users", "admin"), canCreate: true, view: "admin" });

  it("has numbers for every sub-module that asks for them, and no others", () => {
    const keyed = MODULES.flatMap((m) => m.pages.filter((p) => p.key).map((p) => `${m.key}/${p.key}`));
    expect([...DASH_KEYS].sort()).toEqual(keyed.sort());
  });

  it("adds no page or tab of its own to the menu", () => {
    expect(hrefs(admin).filter((h) => h.startsWith("/overview"))).toEqual([]);
    expect(admin.flatMap((m) => m.pages.map((p) => p.label))).not.toContain("Overview");
    expect(admin.find((m) => m.key === "work")!.pages[0].tabs[0].href).toBe("/work-orders");
  });

  it("finds the sub-module of a screen", () => {
    expect(placeOf(admin, "/work-orders")?.page.key).toBe("jobs");
    expect(placeOf(admin, "/work-orders/abc")?.tab.href).toBe("/work-orders");
  });

  it("leaves the screens of technicians, gate staff, field staff and the Tech view plain", () => {
    expect(widgetsFor(person("TECHNICIAN"), null)).toBe(false);
    expect(widgetsFor(person("GATE_STAFF"), null)).toBe(false);
    expect(widgetsFor(person("STANDARD_USER"), { view: null })).toBe(false);
    expect(widgetsFor(person("ADMIN"), { view: "tech" })).toBe(false);
    expect(widgetsFor(person("ADMIN"), { view: "admin" })).toBe(true);
    expect(widgetsFor(person("VIEWER"), { view: null })).toBe(true);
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
