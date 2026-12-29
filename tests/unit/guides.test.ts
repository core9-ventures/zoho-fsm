import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { audienceOf, FAQS, faqsFor } from "@/lib/faqs";
import { BUTTONS, FIELDS, SCREEN_WORDS, wordKey, wordMeaning } from "@/lib/glossary";
import { mayDo } from "@/lib/guide-rights";
import { TILES } from "@/lib/glossary-tiles";
import { aboutScreen, isOn, SCREENS, TASKS, tasksFor, TECH_TASKS } from "@/lib/guides";
import { CUSTOMER_MODULES, FIELD_MODULES, MODULES, ND_TECH_MODULES } from "@/lib/modules";

const APP = join(process.cwd(), "src", "app");
const groups = readdirSync(APP).filter((d) => d.startsWith("("));
const pathOf = (href: string) => href.split("?")[0];
/** A page of its own, or a folder of pages such as /ds/records. */
const isScreen = (href: string) => groups.some((g) => existsSync(join(APP, g, ...pathOf(href).split("/"))));

describe("guide", () => {
  it("only names screens that exist", () => {
    const steps = [...TASKS, ...TECH_TASKS].flatMap((t) => t.steps.flatMap((s) => (s.at ? [s.at] : [])));
    expect([...Object.keys(SCREENS), ...Object.keys(SCREEN_WORDS), ...steps].filter((h) => !isScreen(h))).toEqual([]);
  });

  it("says what every screen in every menu is for", () => {
    const hrefs = [MODULES, CUSTOMER_MODULES, FIELD_MODULES, ND_TECH_MODULES].flat().flatMap((m) => m.pages.flatMap((p) => p.tabs.map((t) => pathOf(t.href))));
    expect([...new Set(hrefs)].filter((h) => !aboutScreen(h))).toEqual([]);
  });

  it("knows where every step belongs", () => {
    for (const t of [...TASKS, ...TECH_TASKS]) {
      expect(t.steps[0].at, t.key).toBeTruthy();
      for (const s of t.steps) expect(!!(s.at || s.on), `${t.key}: ${s.title}`).toBe(true);
    }
  });

  it("shows a person only tasks and steps on screens they may open", () => {
    const client = tasksFor(["/ds/fleet", "/ds/service"]);
    expect(client.map((t) => t.key)).toEqual(["service-life"]);
    expect(client[0].steps.some((s) => s.at === "/ds/invoicing")).toBe(false);
    expect(tasksFor([])).toEqual([]);
    expect(tasksFor("tech")).toBe(TECH_TASKS);
  });

  it("leaves out what a person has no right to do", () => {
    const office = MODULES.flatMap((m) => m.pages.flatMap((p) => p.tabs.map((t) => t.href)));
    const keys = (role: string, permissions: string[] | null, canCreate = true) =>
      tasksFor(office, mayDo({ role, customRoleId: permissions && "r1", permissions: (permissions ?? []) as never[] }, { canCreate }));
    expect(keys("ADMIN", null)).toEqual(TASKS.filter((t) => office.includes(t.steps[0].at!)));
    const dispatcher = keys("DISPATCHER", null);
    expect(dispatcher.map((t) => t.key)).not.toContain("people");
    expect(dispatcher.find((t) => t.key === "approve")!.steps.some((s) => s.needs === "top")).toBe(false);
    const looks = keys("ADMIN", ["dispatch:view", "installations:view"], false).map((t) => t.key);
    for (const k of ["plan-job", "plan-visit", "approve", "attendance", "people", "log-visit"]) expect(looks).not.toContain(k);
    expect(looks).toContain("health");
  });

  it("does not take the move screen for a vehicle", () => {
    const vehicle = TASKS[0].steps[2];
    expect(isOn(vehicle, "/ds/fleet/abc")).toBe(true);
    expect(isOn(vehicle, "/ds/fleet")).toBe(false);
    expect(aboutScreen("/ds/fleet/abc")).toMatch(/one vehicle/);
    expect(aboutScreen("/ds/fleet/move")).toMatch(/^Move/);
  });
});

describe("questions", () => {
  const office = MODULES.flatMap((m) => m.pages.flatMap((p) => p.tabs.map((t) => t.href)));
  const client = CUSTOMER_MODULES.flatMap((m) => m.pages.flatMap((p) => p.tabs.map((t) => t.href)));

  it("knows each kind of person by their menu", () => {
    const of = (m: typeof MODULES) => audienceOf(m.flatMap((x) => x.pages.flatMap((p) => p.tabs.map((t) => t.href))));
    expect([of(MODULES), of(CUSTOMER_MODULES), of(FIELD_MODULES), of(ND_TECH_MODULES), audienceOf("tech")]).toEqual(["office", "client", "field", "nd", "tech"]);
  });

  it("only names screens and tasks that exist", () => {
    expect(FAQS.flatMap((f) => [...(f.needs ?? []), ...(f.at ? [f.at] : [])]).filter((h) => !isScreen(h))).toEqual([]);
    const keys = [...TASKS, ...TECH_TASKS].map((t) => t.key);
    expect(FAQS.filter((f) => f.task && !keys.includes(f.task))).toEqual([]);
    expect(FAQS.filter((f) => /[—–]/.test(f.q + f.a))).toEqual([]);
  });

  it("gives each person only their own questions", () => {
    expect(faqsFor(client, "/").some((f) => f.who.every((w) => w === "office"))).toBe(false);
    const dispatcher = office.filter((h) => !["/users", "/roles", "/companies", "/ds/users"].includes(h));
    const asked = faqsFor(dispatcher, "/").map((f) => f.at);
    expect(asked).toContain("/work-orders");
    expect(asked).not.toContain("/users");
    expect(faqsFor(office, "/").map((f) => f.at)).toContain("/users");
    expect(faqsFor("tech", "/").every((f) => f.who.includes("tech"))).toBe(true);
  });

  it("puts questions about the open screen first", () => {
    expect(faqsFor(office, "/attendance")[0].at).toBe("/attendance");
  });
});

describe("glossary", () => {
  it("finds a word with a count, star or capital", () => {
    expect(wordKey("  Region * ")).toBe("region");
    expect(wordKey("Move vehicles (12)")).toBe("move vehicles");
    expect(wordMeaning("fields", "Region *", "/ds/fleet")).toBe(FIELDS.region);
    expect(wordMeaning("buttons", "Something new", "/")).toBeUndefined();
    expect(wordMeaning("buttons", "constructor", "/")).toBeUndefined();
  });

  it("explains every number tile", () => {
    const files = readdirSync(join(process.cwd(), "src"), { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".tsx") || f.includes("overview.service"));
    const labels = files.flatMap((f) => {
      const code = readFileSync(join(process.cwd(), "src", f), "utf8");
      return [...code.matchAll(/<Kpi\s+label="([^"]+)"|n\.add\([^{\n]+\{ label: "([^"]+)"|out\.facts\.push\(\{ label: "([^"]+)"/g)].map((m) => m[1] ?? m[2] ?? m[3]);
    });
    expect(labels.length).toBeGreaterThan(80);
    expect([...new Set(labels)].filter((l) => !wordMeaning("tiles", l, "/") && !wordMeaning("buttons", l, "/"))).toEqual([]);
  });

  it("uses the words of the screen first", () => {
    expect(wordMeaning("buttons", "Start", "/my-attendance")).not.toBe(BUTTONS.start);
    expect(wordMeaning("buttons", "Start", "/my-jobs")).toBe(BUTTONS.start);
  });

  it("has keys that can be found, and short text without long dashes", () => {
    const own = Object.values(SCREEN_WORDS).flatMap((s) => [s.buttons ?? {}, s.fields ?? {}, s.tiles ?? {}]);
    for (const [key, text] of [BUTTONS, FIELDS, TILES, ...own].flatMap((w) => Object.entries(w))) {
      expect(wordKey(key), key).toBe(key);
      expect(text.length, key).toBeLessThan(130);
      expect(text, key).not.toMatch(/[—–]/);
    }
  });
});
