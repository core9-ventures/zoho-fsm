import { describe, expect, it } from "vitest";
import { createOutbox, type FileAnswer, type Send } from "@/lib/ds/visit-outbox";
import { memoryStore, type WaitingVisit } from "@/lib/ds/visit-store";
import { categoryOfSlot, pictureLabel, placeFiles } from "@/modules/ds/records/visit-photos";
import { momentOf } from "@/modules/ds/records/records.track";

const data = { type: "Service", vid: "V1", date: "2026-12-27", status: "Draft", leaving: false, tampering: [], checks: {}, hwCheck: {} } as WaitingVisit["data"];
const visit = (o: Partial<WaitingVisit> = {}) => ({
  visit: "a", code: null, owner: "me", customer: "c1", customerName: "One", label: "ABC-123 · Service", data, begin: null, submit: null, ...o,
});
const photo = (name: string) => ({ visit: "a", owner: "me", category: "Before", slot: null as string | null, name, blob: new Blob(["x"]), gps: null });

/** A portal that can be out of reach, and remembers what it was sent. */
function portal(o: Partial<Send> = {}) {
  const log: string[] = [];
  const net = { up: true };
  const reach = () => {
    if (!net.up) throw new Error("no signal");
  };
  const send: Send = {
    save: async (v) => (reach(), log.push(`save ${v.code ?? "new"}`), { ok: true, data: { code: "pt-1" } }),
    file: async (code, f) => (reach(), log.push(`file ${code} ${f.name}`), "sent"),
    submit: async (code) => (reach(), log.push(`submit ${code}`), { ok: true, data: null }),
    ...o,
  };
  return { log, net, box: createOutbox(async () => store, send) };
}
let store = memoryStore();
const fresh = (o?: Partial<Send>) => ((store = memoryStore()), portal(o));

describe("visits kept on the phone", () => {
  it("sends the visit, then its photos, then the submit", async () => {
    const { box, log } = fresh();
    await box.addFile(photo("1.jpg"));
    await box.addFile(photo("2.jpg"));
    await box.put(visit({ submit: { fix: null, at: "2026-12-27T08:00:00Z" } }));
    expect(await box.send("a")).toEqual({ state: "sent", code: "pt-1" });
    expect(log).toEqual(["save new", "file pt-1 1.jpg", "file pt-1 2.jpg", "submit pt-1"]);
    expect(await box.list("me")).toEqual({ visits: [], files: [] });
  });

  it("keeps everything without a signal and sends it once when it is back", async () => {
    const { box, log, net } = fresh();
    net.up = false;
    await box.addFile(photo("1.jpg"));
    await box.put(visit({ begin: { fix: null, at: "2026-12-27T07:00:00Z" } }));
    expect((await box.send("a")).state).toBe("waiting");
    // Submitted later, still without a signal: the start stays with it.
    await box.put(visit({ submit: { fix: null, at: "2026-12-27T08:00:00Z" } }));
    expect((await box.visitOf("a"))?.begin?.at).toBe("2026-12-27T07:00:00Z");
    expect((await box.list("me")).files).toHaveLength(1);
    net.up = true;
    await Promise.all([box.sendAll("me", "c1"), box.sendAll("me", "c1")]);
    expect(log).toEqual(["save new", "file pt-1 1.jpg", "submit pt-1"]);
  });

  it("goes on where it stopped when the signal drops during the photos", async () => {
    let n = 0;
    const { box, log } = fresh({ file: async (): Promise<FileAnswer> => (++n === 2 ? "retry" : "sent") });
    await box.addFile(photo("1.jpg"));
    await box.addFile(photo("2.jpg"));
    await box.put(visit());
    expect(await box.send("a")).toEqual({ state: "waiting", code: "pt-1" });
    expect((await box.list("me")).files.map((f) => f.name)).toEqual(["2.jpg"]);
    expect((await box.send("a")).state).toBe("sent");
    expect(log).toEqual(["save new"]);
  });

  it("keeps a refused visit with the reason and does not send it again by itself", async () => {
    let tries = 0;
    const { box } = fresh({ save: async () => (tries++, { ok: false, error: "Select a vehicle from the fleet." }) });
    await box.put(visit());
    await box.sendAll("me", "c1");
    await box.sendAll("me", "c1");
    expect(tries).toBe(1);
    expect((await box.visitOf("a"))?.error).toBe("Select a vehicle from the fleet.");
  });

  it("goes on under the same code after a refused submit is corrected", async () => {
    const answers = [{ ok: false as const, error: "Cannot submit yet: Enter the technician name" }, { ok: true as const, data: null }];
    const { box, log } = fresh({ submit: async () => answers.shift()! });
    await box.addFile(photo("1.jpg"));
    await box.put(visit({ submit: { fix: null, at: "2026-12-27T08:00:00Z" } }));
    expect((await box.send("a")).state).toBe("refused");
    await box.put(visit());
    expect(await box.send("a")).toEqual({ state: "sent", code: "pt-1" });
    expect(log).toEqual(["save new", "file pt-1 1.jpg", "save pt-1"]);
  });

  it("tries again after an expired sign-in, and takes a lost submit answer as sent", async () => {
    const answers = ["Please sign in to continue.", "This record is already submitted."];
    const { box } = fresh({ submit: async () => ({ ok: false, error: answers.shift()! }) });
    await box.put(visit({ submit: { fix: null, at: "2026-12-27T08:00:00Z" } }));
    expect((await box.send("a")).state).toBe("waiting");
    expect((await box.send("a")).state).toBe("sent");
  });

  it("sends only this person's visits, and only for the open client", async () => {
    const { box, log } = fresh();
    await box.put(visit({ visit: "b", owner: "other" }));
    await box.put(visit({ visit: "c", customer: "c2" }));
    await box.sendAll("me", "c1");
    expect(log).toEqual([]);
  });

  it("keeps one photo per box: taking it again replaces it, other photos add up", async () => {
    const { box } = fresh();
    for (const [name, slot] of [["1.jpg", "FRONT"], ["2.jpg", "FRONT"], ["3.jpg", "OTHER_BEFORE"], ["4.jpg", "OTHER_BEFORE"]])
      await box.addFile({ ...photo(name), slot });
    expect((await box.filesOf("a")).map((f) => f.name).sort()).toEqual(["2.jpg", "3.jpg", "4.jpg"]);
  });

  it("shows older files, which have no box, in the right place", () => {
    const f = (kind: string, category: string, slot: string | null = null) => ({ kind, category, slot });
    const at = placeFiles([f("image", "Before"), f("image", "Delivery challan"), f("image", "Delivery challan"), f("video", "After"), f("video", "After"), f("pdf", "Supporting Documents"), f("image", "Before", "FRONT")]);
    expect(at.map((p) => p.slot)).toEqual(["OTHER_BEFORE", "DELIVERY_CHALLAN", "OTHER_AFTER", "VIDEO_AFTER", null, null, "FRONT"]);
    expect([pictureLabel("Before", "METER_1"), pictureLabel("After", "VIDEO_AFTER"), pictureLabel("Delivery challan", "DELIVERY_CHALLAN"), pictureLabel("During", null)]).toEqual(["Before: Meter", "After: Video", "Delivery challan", "During"]);
    expect(["METER_1", "DELIVERY_CHALLAN", "METER_2", "VIDEO_BEFORE", "OTHER_TAMPERING"].map(categoryOfSlot)).toEqual(["Before", "Delivery challan", "After", "Before", "Tampering Evidence"]);
  });

  it("believes the phone's time only when it can be true", () => {
    const now = new Date("2026-12-27T12:00:00Z");
    expect(momentOf("2026-12-27T08:00:00Z", now).toISOString()).toBe("2026-12-27T08:00:00.000Z");
    for (const at of [undefined, "2026-12-27T13:00:00Z", "2026-12-01T08:00:00Z", "x"]) expect(momentOf(at, now)).toBe(now);
  });
});
