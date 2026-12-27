import { describe, expect, it } from "vitest";
import { alertPosition, distanceKm } from "@/lib/geo";
import { pointOf, trackOf, withTrack } from "@/modules/ds/records/records.track";

describe("positions of vehicles and technicians", () => {
  it("reads the position in an alert, longitude first", () => {
    expect(alertPosition("74.3587,31.5204")).toEqual({ lat: 31.5204, lng: 74.3587 });
    expect(alertPosition("31.5204, 74.3587")).toEqual({ lat: 31.5204, lng: 74.3587 });
    for (const bad of [null, "", "0,0", "Lahore Motorway", "74.3587", "200,31"]) expect(alertPosition(bad)).toBeNull();
  });

  it("measures distance in kilometres", () => {
    expect(distanceKm(31.5204, 74.3587, 31.5204, 74.3587)).toBe(0);
    expect(distanceKm(31.5204, 74.3587, 24.8607, 67.0011)).toBeCloseTo(1021, -2);
  });

  it("keeps the first start and the first end of a visit, and everything else in the record", () => {
    const tech = { id: "t1", fullName: "Test Technician" };
    const fix = { lat: 31.52041234, lng: 74.3587, accuracy: 12.4 };
    const first = pointOf(tech, fix, new Date("2026-12-27T05:00:00Z"));
    expect(first).toEqual({ at: "2026-12-27T05:00:00.000Z", lat: 31.520412, lng: 74.3587, accuracy: 12, by: "Test Technician", byId: "t1" });
    const started = withTrack({ deviceOwner: "Client" }, { start: first });
    const again = withTrack(started, { start: pointOf(tech, null), end: pointOf(tech, fix) });
    expect(trackOf(again).start).toEqual(first);
    expect(trackOf(again).end?.lat).toBe(31.520412);
    expect(again).toMatchObject({ deviceOwner: "Client" });
  });

  it("records a start with location off, without a position", () => {
    expect(pointOf({ id: "t1", fullName: "Test Technician" }, null)).toMatchObject({ lat: null, lng: null, accuracy: null });
  });
});
