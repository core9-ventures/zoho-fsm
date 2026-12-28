import { describe, expect, it } from "vitest";
import { afterClose, readTabs, reopen } from "@/lib/ds/client-tabs";
import { menuOfClient, ndTabOf, tabOnScreen } from "@/lib/menu";
import { MODULES, openEntry } from "@/lib/modules";

const clients = ["ul", "mg", "ne"];

describe("open client tabs", () => {
  it("starts with the client on screen", () => {
    for (const saved of [null, "not json", "3", '{"open":7}']) expect(readTabs(saved, clients, "ul")).toEqual({ open: ["ul"], at: {} });
  });

  it("keeps the order and pages, adds the client on screen, and drops clients the person no longer has", () => {
    const saved = JSON.stringify({ open: ["ne", "gone", "ul", "ne"], at: { ne: "/nd/chat", gone: "/home" } });
    expect(readTabs(saved, clients, "mg")).toEqual({ open: ["ne", "ul", "mg"], at: { ne: "/nd/chat" } });
  });

  it("gives ND a tab with only its own screens, and keeps it in the menu for people without Nestlé", () => {
    const people = (open: string, keys = clients) => ({ clients: keys.map((k) => ({ id: k, key: k, name: k })), customerId: open });
    const shown = (...a: [ReturnType<typeof people> | null, string]) => menuOfClient(MODULES, ...a).map((m) => m.key);
    const hasNd = (keys: string[]) => keys.some((k) => k.startsWith("nd-"));
    expect(hasNd(shown(people("ne"), "/home"))).toBe(false);
    expect(hasNd(shown(people("ul"), "/home"))).toBe(false);
    expect(shown(people("ul"), "/nd/chat")).toEqual(["nd-home", "nd-trips", "nd-inspections", "nd-recovery", "nd-chat", "settings"]);
    expect(shown(people("ul", ["ul"]), "/home")).toEqual(MODULES.map((m) => m.key));
    expect(shown(null, "/home")).toEqual(MODULES.map((m) => m.key));
    const tab = ndTabOf(MODULES, people("ul"));
    expect(tab).toMatchObject({ clientId: "ne", home: "/nd/home" });
    expect([tabOnScreen(tab, "ne", "/nd/redo"), tabOnScreen(tab, "ne", "/home"), tabOnScreen(null, "ul", "/nd/redo")]).toEqual(["nd", "ne", "ul"]);
    expect(ndTabOf(MODULES.filter((m) => m.key !== "nd-home"), people("ne"))).toBeNull();
  });

  it("remembers ND pages with the ND tab only", () => {
    const saved = JSON.stringify({ open: ["ne", "nd"], at: { ne: "/nd/chat", nd: "/nd/redo" } });
    expect(readTabs(saved, [...clients, "nd"], "ne")).toEqual({ open: ["ne", "nd"], at: { nd: "/nd/redo" } });
    expect(readTabs(JSON.stringify({ open: ["nd"], at: { nd: "/home" } }), [...clients, "nd"], "nd").at).toEqual({});
  });

  it("gives every ND function a button of its own, and marks the open list", () => {
    const nd = MODULES.filter((m) => m.key.startsWith("nd-"));
    expect(nd.map((m) => m.label)).toEqual(["ND home", "Trips", "Inspections", "Device recovery", "ND team chat"]);
    const open = (query: string) => openEntry(nd[3], "/nd/redo", new URLSearchParams(query));
    expect([open(""), open("tab=removal"), open("tab=removal&search=x"), open("tab=other")]).toEqual(["/nd/redo", "/nd/redo?tab=removal", "/nd/redo?tab=removal", "/nd/redo"]);
  });

  it("never goes back to an address outside the app", () => {
    const saved = JSON.stringify({ open: ["ul", "mg", "ne"], at: { ul: "//evil.test", mg: "https://evil.test", ne: "/\\evil.test" } });
    expect(readTabs(saved, clients, "ul").at).toEqual({});
  });

  it("shows the next tab after closing one, or the one before when it was the last, and forgets its page", () => {
    const tabs = { open: clients, at: { mg: "/home" } };
    expect(afterClose(tabs, "mg")).toEqual({ next: { open: ["ul", "ne"], at: {} }, show: "ne" });
    expect(afterClose(tabs, "ne").show).toBe("mg");
  });

  it("can close every tab, and stays without one on the Clients page", () => {
    expect(afterClose({ open: ["ul"], at: {} }, "ul")).toEqual({ next: { open: [], at: {} }, show: null });
    expect(readTabs('{"open":[]}', clients, null)).toEqual({ open: [], at: {} });
  });

  it("undoes a close: the tab is back in its place, on its page", () => {
    const tabs = { open: clients, at: { mg: "/tower/health?tab=offline" } };
    expect(reopen(afterClose(tabs, "mg").next, "mg", 1, tabs.at.mg)).toEqual(tabs);
    expect(reopen(tabs, "mg", 0, "/home")).toBe(tabs);
  });
});
