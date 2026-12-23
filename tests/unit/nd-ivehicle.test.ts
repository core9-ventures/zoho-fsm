/**
 * The iVehicle screenshot reader without Tesseract: made-up OCR lines on a made-up image (white, with green ticks
 * painted where the real app shows them).
 */
import { describe, expect, it } from "vitest";
import { NO_ALERT_FIX, explainNoAlert, type TestOutcome } from "@/modules/nd/nd.bot";
import { deviceIdOf, headerValues, joinRows, plateOf, readLines, type OcrLine } from "@/modules/nd/nd.ivehicle";

const W = 1400;
const H = 2400;
const GREEN = [36, 190, 90];
const GREY = [176, 176, 176];

/** A white image with squares of colour at the given places. */
function image(spots: { x: number; y: number; colour: number[] }[]): Buffer {
  const rgb = Buffer.alloc(W * H * 3, 255);
  for (const s of spots)
    for (let y = s.y; y < s.y + 36; y++)
      for (let x = s.x; x < s.x + 36; x++) rgb.set(s.colour, (y * W + x) * 3);
  return rgb;
}

const line = (text: string, x0: number, y0: number, x1 = x0 + text.length * 16, y1 = y0 + 30): OcrLine => ({ text, x0, y0, x1, y1 });

const header = [
  line("Equipment No", 90, 240),
  line("9671526073501", 85, 300, 412, 360),
  line("License plate", 770, 240),
  line("JZ-8115", 768, 300, 965, 360),
];
const cards = [line("GPS location", 220, 990), line("Network status", 726, 990), line("Recording", 220, 1190), line("Platform", 726, 1171)];
const tickSpots = [
  { x: 500, y: 985 },
  { x: 1240, y: 985 },
  { x: 500, y: 1185 },
  { x: 1240, y: 1180 },
];

describe("iVehicle screenshot reader", () => {
  it("all four ticks green, the plate and the device number under their labels", () => {
    const read = readLines([...header, ...cards], image(tickSpots.map((s) => ({ ...s, colour: GREEN }))), W, H, 700);
    expect(read).toEqual({
      isIVehicle: true,
      ticks: [
        { key: "GPS", label: "GPS location", ok: true },
        { key: "NETWORK", label: "Network status", ok: true },
        { key: "RECORDING", label: "Recording", ok: true },
        { key: "PLATFORM", label: "Platform Connection", ok: true },
      ],
      plate: "JZ-8115",
      deviceId: "9671526073501",
      corCode: "COR-3501",
    });
  });

  it("a grey or missing tick is not OK; a card whose name was not read is unknown", () => {
    const spots = [{ ...tickSpots[0], colour: GREEN }, { ...tickSpots[1], colour: GREY }, { ...tickSpots[3], colour: GREEN }];
    const read = readLines([...header, cards[0], cards[1], cards[3]], image(spots), W, H, 700);
    expect(read.isIVehicle && read.ticks.map((t) => t.ok)).toEqual([true, false, null, true]);
  });

  it("the green tick of the right card does not count for the left card", () => {
    const spots = [{ ...tickSpots[1], colour: GREEN }];
    const read = readLines([...header, ...cards], image(spots), W, H, 700);
    expect(read.isIVehicle && read.ticks.map((t) => t.ok)).toEqual([false, true, false, false]);
  });

  it("two cards OCR joined into one line: each name is found by its word, with its own tick", () => {
    const word = (text: string, x0: number, y0: number) => ({ text, x0, y0, x1: x0 + text.length * 16, y1: y0 + 30 });
    const row = {
      ...line("© GPS location © cB Network status", 180, 990, 1000),
      words: [word("©", 180, 990), word("GPS", 220, 990), word("location", 290, 990), word("©", 680, 990), word("cB", 700, 990), word("Network", 726, 990), word("status", 860, 990)],
    };
    const spots = [{ ...tickSpots[0], colour: GREEN }, { ...tickSpots[1], colour: GREEN }];
    const read = readLines([...header, row, cards[2], cards[3]], image(spots), W, H, 700);
    expect(read.isIVehicle && read.ticks.map((t) => t.ok)).toEqual([true, true, false, false]);
  });

  it("any other picture is not an iVehicle screenshot", () => {
    expect(readLines([line("Bilty", 100, 100), line("GPS location", 200, 400)], image([]), W, H)).toEqual({ isIVehicle: false });
  });

  it("without labels: the plate is on the right of the header, the device number is the long number", () => {
    const lines = [line("6:12", 90, 40), line("IVehicle", 476, 150), line("9671 526073 501", 85, 300, 412, 363), line("JZ", 767, 340, 818, 375), line("8115", 821, 303, 965, 375)];
    expect(headerValues(lines, W, 700)).toEqual({ plate: "JZ-8115", deviceId: "9671526073501" });
  });

  it("reads plates and device numbers the way OCR writes them", () => {
    expect(plateOf("cor—26I5")).toBe("COR-2615");
    expect(plateOf("JZ 8115")).toBe("JZ-8115");
    expect(plateOf("Vehicle status STOP")).toBeNull();
    expect(plateOf("SOIL")).toBeNull();
    expect(deviceIdOf("Phone 6715 2511 2615")).toBe("671525112615");
    expect(deviceIdOf("Number:1")).toBeNull();
    expect(joinRows([line("JZ", 767, 340, 818, 375), line("8115", 821, 303, 965, 375)]).map((l) => l.text)).toEqual(["JZ 8115"]);
  });

  it("no DSM alert at all asks the gate to make one; missing photos/videos keep their own message", () => {
    const fail = (note: string): TestOutcome => ({
      status: "NOT_OK",
      checks: [{ key: "DSM", label: "DSM alert with 4 of 4 attachments", status: "FAIL", note, fix: "x" }],
      result: "x",
    });
    const none = fail("0 DSM alerts in the last 60 minutes (need 1)");
    expect(explainNoAlert(none)).toBe(true);
    expect(none.checks[0]).toMatchObject({ note: "No DSM alert from this vehicle in the last 60 minutes", fix: NO_ALERT_FIX });
    expect(none.result).toContain("Please generate an alert");
    const files = fail("The newest alert has 2 of 4 photos/videos");
    expect(explainNoAlert(files)).toBe(false);
    expect(files.checks[0].fix).toBe("x");
  });
});
