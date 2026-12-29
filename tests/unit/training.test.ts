import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { CUSTOMER_MODULES, FIELD_MODULES, MODULES, ND_TECH_MODULES } from "@/lib/modules";
import { CLIENT_SCENES, CLIENT_SCREENS } from "@/lib/training-client";
import { minutesOf, onStop, PAGES, SCENES, TECH_LESSONS, trainingFor, type Stop } from "@/lib/training";

const APP = join(process.cwd(), "src", "app");
const groups = readdirSync(APP).filter((d) => d.startsWith("("));
const isPage = (href: string) => groups.some((g) => existsSync(join(APP, g, ...href.split("?")[0].split("/"), "page.tsx")));
const hrefsOf = (menu: typeof MODULES) => menu.flatMap((m) => m.pages.flatMap((p) => p.tabs.map((t) => t.href)));
const stopsOf = (menu: typeof MODULES | "tech") => trainingFor(menu).flatMap((l) => l.stops);

describe("training", () => {
  it.each([
    ["office", MODULES],
    ["client", CUSTOMER_MODULES],
    ["field", FIELD_MODULES],
    ["ND technician", ND_TECH_MODULES],
  ])("shows every page in the %s menu, and no other menu page", (_, menu) => {
    const shown = new Set(stopsOf(menu).map((s) => s.at));
    expect([...shown].sort()).toEqual([...new Set(hrefsOf(menu))].sort());
  });

  it("has something to show on every office and client page, not only its name", () => {
    expect([...new Set([...hrefsOf(MODULES), ...hrefsOf(CUSTOMER_MODULES)])].filter((h) => !SCENES[h]?.length && !["/my-jobs", "/ds/installation"].includes(h))).toEqual([]);
  });

  it("speaks to a client's own people in their own words", () => {
    const pages = hrefsOf(CUSTOMER_MODULES);
    expect([...Object.keys(CLIENT_SCENES), ...Object.keys(CLIENT_SCREENS)].filter((h) => !pages.includes(h))).toEqual([]);
    const about = (m: typeof MODULES) => stopsOf(m).find((s) => s.at === "/ds/fleet" && !s.open)!.about;
    expect(about(CUSTOMER_MODULES)).toBe(CLIENT_SCREENS["/ds/fleet"]);
    expect(about(MODULES)).not.toBe(about(CUSTOMER_MODULES));
  });

  it("only names pages that exist", () => {
    expect([...Object.keys(SCENES), ...Object.keys(PAGES), ...TECH_LESSONS.flatMap((l) => l.stops.map((s) => s.at))].filter((h) => !isPage(h))).toEqual([]);
  });

  it("explains every stop in short, plain captions", () => {
    for (const s of [MODULES, CUSTOMER_MODULES, FIELD_MODULES, ND_TECH_MODULES, "tech" as const].flatMap((m) => stopsOf(m))) {
      expect(s.about, s.title).not.toBe("");
      for (const text of [s.about, ...s.scenes.flatMap((x) => [x.title, x.text])]) {
        expect(text.length, text).toBeLessThan(170);
        expect(text, text).not.toMatch(/[—–]/);
      }
      for (const x of s.scenes) expect(x.find, x.title).toBeTruthy();
    }
  });

  it("gives every lesson a key of its own and a length", () => {
    const lessons = trainingFor(MODULES);
    expect(new Set(lessons.map((l) => l.key)).size).toBe(lessons.length);
    expect(lessons.every((l) => minutesOf(l) >= 1)).toBe(true);
    expect(trainingFor([])).toEqual([]);
  });

  it("knows which page is on the screen", () => {
    const stop = (at: string): Stop => ({ at, title: "", about: "", scenes: [] });
    expect(onStop(stop("/nd/redo?tab=removal"), "/nd/redo", "?tab=removal&page=2")).toBe(true);
    expect(onStop(stop("/nd/redo"), "/nd/redo", "?tab=removal")).toBe(false);
    expect(onStop(stop("/nd/redo"), "/nd/redo", "?q=x")).toBe(true);
    const [vehicle, add, move] = PAGES["/ds/fleet"].map((p): Stop => ({ ...stop("/ds/fleet"), open: { css: p.css, on: p.on } }));
    expect([vehicle, add, move].map((s) => onStop(s, "/ds/fleet/move", ""))).toEqual([false, false, true]);
    expect(onStop(vehicle, "/ds/fleet/abc", "")).toBe(true);
  });
});
