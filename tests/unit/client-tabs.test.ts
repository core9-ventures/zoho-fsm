import { describe, expect, it } from "vitest";
import { afterClose, readTabs, reopen } from "@/lib/ds/client-tabs";
import { menuOfClient } from "@/lib/menu";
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

  it("has ND with Nestlé only, and keeps it for people without Nestlé and on an ND page", () => {
    const people = (open: string, keys = clients) => ({ clients: keys.map((k) => ({ id: k, key: k, name: k })), customerId: open });
    const hasNd = (...a: [ReturnType<typeof people> | null, string]) => menuOfClient(MODULES, ...a).some((m) => m.key.startsWith("nd-"));
    expect(hasNd(people("ne"), "/home")).toBe(true);
    expect(hasNd(people("ul"), "/home")).toBe(false);
    expect(hasNd(people("ul"), "/nd/chat")).toBe(true);
    expect(hasNd(people("ul", ["ul"]), "/home")).toBe(true);
    expect(hasNd(null, "/home")).toBe(true);
  });

  it("gives every ND function a button of its own, and marks the open list", () => {
    const nd = MODULES.filter((m) => m.key.startsWith("nd-"));
    expect(nd.map((m) => m.label)).toEqual(["Trips", "Inspections", "Device recovery", "ND team chat"]);
    const open = (query: string) => openEntry(nd[2], "/nd/redo", new URLSearchParams(query));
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
