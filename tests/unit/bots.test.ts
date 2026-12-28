/** The bots' own rules: who gets a job and when, and what is missing on an installation. */
import { describe, expect, it } from "vitest";
import { nextSlot, suggest, type Tech } from "@/modules/bots/dispatch.rules";
import { installationProblems } from "@/modules/bots/installation.rules";
import { INSTALLATION_SLOTS, REMOVAL_HIDDEN_SLOTS } from "@/modules/installations/installations.schema";

const at = (s: string) => Date.parse(`${s}:00Z`);
const say = (ms: number | null) => (ms === null ? null : new Date(ms).toISOString().slice(0, 16));
const tech = (name: string, more: Partial<Tech> = {}): Tech => ({
  id: name, name, workStart: "09:00", workEnd: "18:00", workingDays: ["MON", "TUE", "WED", "THU", "FRI"], busy: [], at: null, transporters: [], ...more,
});
const all = () => true;

describe("nextSlot", () => {
  // 28 December 2026 is a Monday.
  it("starts half an hour from now, on a half hour", () => expect(say(nextSlot(tech("A"), at("2026-12-28T10:07")))).toBe("2026-12-28T11:00"));
  it("waits for the working hours, and skips days off", () => {
    expect(say(nextSlot(tech("A"), at("2026-12-28T03:00")))).toBe("2026-12-28T09:00");
    expect(say(nextSlot(tech("A"), at("2026-12-28T17:10")))).toBe("2026-12-29T09:00");
    expect(say(nextSlot(tech("A"), at("2027-01-01T17:30")))).toBe("2027-01-04T09:00");
  });
  it("goes around booked visits, in any order", () => {
    const busy = [
      { start: at("2026-12-28T12:30"), end: at("2026-12-28T13:10") },
      { start: at("2026-12-28T11:00"), end: at("2026-12-28T12:00") },
    ];
    expect(say(nextSlot(tech("A", { busy }), at("2026-12-28T10:07")))).toBe("2026-12-28T13:30");
  });
  it("says so when nobody works", () => expect(nextSlot(tech("A", { workingDays: [] }), at("2026-12-28T10:00"))).toBeNull());
});

describe("suggest", () => {
  const now = at("2026-12-28T10:00");
  const lahore = { lat: 31.52, lng: 74.35 };
  const karachi = { lat: 24.86, lng: 67.0 };
  it("prefers the technician who is near", () => {
    const [s] = suggest([{ id: "1", at: lahore, transporter: null }], [tech("Far", { at: karachi }), tech("Near", { at: lahore })], now, all);
    expect(s).toMatchObject({ tech: "Near", km: 0 });
  });
  it("shares the jobs and never books an hour twice", () => {
    const jobs = ["1", "2", "3", "4"].map((id) => ({ id, at: null, transporter: null }));
    const plan = suggest(jobs, [tech("A"), tech("B")], now, all);
    expect(plan.map((p) => p.tech)).toEqual(["A", "B", "A", "B"]);
    expect(new Set(plan.map((p) => `${p.tech}${p.start}`)).size).toBe(4);
  });
  it("keeps to the transporters a technician works for", () => {
    const scope = (t: string | null, list: string[]) => list.includes(t ?? "");
    const people = [tech("A", { transporters: ["NLC"] })];
    expect(suggest([{ id: "1", at: null, transporter: "Other" }], people, now, scope)).toEqual([]);
    expect(suggest([{ id: "1", at: null, transporter: "NLC" }], people, now, scope)).toHaveLength(1);
  });
});

describe("installationProblems", () => {
  const good = { kind: "INSTALLATION", hasTempSensor: false, customerId: "c", simNo: "1", imei: "2", location: "Yard", deviceType: "DriveSense Device", clientApprovedBy: "Ali", city: "Lahore", latitude: 31.52, longitude: 74.35, fillLatitude: 31.521, fillLongitude: 74.351 };
  const photos = (keys: string[]) => keys.map((slot) => ({ slot, kind: "PHOTO" }));
  const every = INSTALLATION_SLOTS.map((s) => s.key as string);
  it("finds nothing on a complete record", () => expect(installationProblems(good, photos(every))).toEqual([]));
  it("names the missing photo", () => expect(installationProblems(good, photos(every.filter((k) => k !== "METER_2")))).toEqual(["missing photo After: Meter"]));
  it("does not ask a removal for photos of fitted devices", () =>
    expect(installationProblems({ ...good, kind: "REMOVAL" }, photos(every.filter((k) => !REMOVAL_HIDDEN_SLOTS.includes(k))))).toEqual([]));
  it("asks a new installation for what the approval needs, and a removal not", () => {
    const bare = { ...good, customerId: null, simNo: "", imei: null };
    expect(installationProblems(bare, photos(every))).toEqual(["no company", "no SIM number", "no IMEI number"]);
    expect(installationProblems({ ...bare, kind: "UNINSTALLATION" }, photos(every))).toEqual([]);
  });
  it("sees missing details, and a form filled in somewhere else", () => {
    expect(installationProblems({ ...good, city: " ", clientApprovedBy: null, latitude: null }, [])).toEqual(["no photos", "no name of the client's person who approved", "no city", "no location"]);
    expect(installationProblems({ ...good, fillLatitude: 24.86, fillLongitude: 67 }, photos(every))[0]).toMatch(/^filled in 1\d{3} km/);
  });
});
