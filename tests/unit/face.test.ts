import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import sharp from "sharp";
import { afterEach, describe, expect, it, vi } from "vitest";
import { openBytes, sealBytes } from "@/lib/ds/secret-box";
import { compareDrivers, modelFile } from "@/modules/tower/face";
import { alike, changeOf, driverOf, FACE_SIZE, facesOf, isClear, straighten, type Face, type Raw, type Spot } from "@/modules/tower/face.rules";

/** Where the spots of a straightened face are, so a face that is straight already must come out unchanged. */
const STRAIGHT: Spot[] = [[38.2946, 51.6963], [73.5318, 51.5014], [56.0252, 71.7366], [41.5493, 92.3655], [70.7299, 92.2041]];
const face = (over: Partial<Face> = {}): Face => ({ x: 0, y: 0, w: 100, h: 120, score: 0.9, spots: STRAIGHT, ...over });

function raw(hits: { step: number; at: number; score: number }[]): Raw {
  const out: Raw = {};
  for (const step of [8, 16, 32]) {
    const n = (640 / step) ** 2;
    Object.assign(out, { [`cls_${step}`]: new Float32Array(n), [`obj_${step}`]: new Float32Array(n), [`bbox_${step}`]: new Float32Array(n * 4), [`kps_${step}`]: new Float32Array(n * 10) });
  }
  for (const { step, at, score } of hits) {
    out[`cls_${step}`][at] = score;
    out[`obj_${step}`][at] = score;
  }
  return out;
}

afterEach(() => vi.unstubAllGlobals());

describe("faces in the answer of the detector", () => {
  it("puts them back where they are in the large picture, once each", () => {
    // Column 2, row 1 of the 32 grid; the picture was made half as large. Its neighbour is the same face.
    const [f, ...rest] = facesOf(raw([{ step: 32, at: 22, score: 0.95 }, { step: 32, at: 22 + 10, score: 0.5 }]), 0.5);
    expect(rest).toEqual([]);
    expect(f).toMatchObject({ x: 96, y: 32, w: 64, h: 64 });
    expect(f.score).toBeCloseTo(0.95);
  });
  it("takes the largest one as the driver, and only a face that looks at the camera", () => {
    expect(driverOf([])).toBeNull();
    expect(driverOf([face({ w: 50 }), face({ w: 90 })])?.w).toBe(90);
    expect(isClear(face())).toBe(true);
    expect(isClear(face({ w: 30, h: 30 }))).toBe(false);
    expect(isClear(face({ spots: [STRAIGHT[0], STRAIGHT[1], [74, 71], STRAIGHT[3], STRAIGHT[4]] }))).toBe(false);
  });
});

describe("straightening a face", () => {
  const p = { width: 224, height: 224, data: new Uint8Array(224 * 224 * 3).map((_, i) => (Math.floor(i / 3) % 224) / 2) };
  const value = (out: Float32Array, x: number, y: number) => out[y * FACE_SIZE + x];
  it("leaves a straight one alone, and makes a large or turned one straight", () => {
    expect(value(straighten(p, STRAIGHT), 60, 60)).toBeCloseTo(30, 0);
    expect(value(straighten(p, STRAIGHT.map(([x, y]): Spot => [x * 2, y * 2])), 60, 60)).toBeCloseTo(60, 0);
    // A quarter turn: what was down is now left to right.
    expect(value(straighten(p, STRAIGHT.map(([x, y]): Spot => [200 - y, x])), 60, 60)).toBeCloseTo(70, 0);
  });
});

describe("the same person or not", () => {
  it("leaves the doubtful middle to a person", () => {
    expect(alike(new Float32Array([1, 2]), new Float32Array([2, 4]))).toBeCloseTo(1);
    expect(alike(new Float32Array([1, 0]), new Float32Array([0, 1]))).toBe(0);
    expect(alike(new Float32Array(2), new Float32Array(2))).toBe(0);
    expect([0.9, 0.5, 0.49, 0.26, 0.25, -0.1].map(changeOf)).toEqual(["SAME", "SAME", "UNSURE", "UNSURE", "CHANGED", "CHANGED"]);
  });
});

describe("safety", () => {
  it("runs the real models without any network, and finds no face where there is none", async () => {
    const calls = vi.fn(() => {
      throw new Error("network");
    });
    vi.stubGlobal("fetch", calls);
    const empty = await sharp({ create: { width: 320, height: 240, channels: 3, background: "#667" } }).jpeg().toBuffer();
    expect(await compareDrivers(empty, empty)).toEqual({ face: false, people: 0, change: "UNSURE" });
    expect(calls).not.toHaveBeenCalled();
  }, 60_000);

  it("refuses a model file that is not the original", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "face-"));
    await writeFile(path.join(dir, "m.onnx"), "other");
    await expect(modelFile({ name: "m.onnx", sha256: "0".repeat(64) }, dir)).rejects.toThrow("not the original");
    await rm(dir, { recursive: true });
  });

  it("seals a file so that it cannot be read or changed", () => {
    const plain = Buffer.from("a picture of a driver");
    const sealed = sealBytes(plain);
    expect(sealed.includes(plain)).toBe(false);
    expect(openBytes(sealed)).toEqual(plain);
    expect(sealBytes(plain)).not.toEqual(sealed);
    sealed[sealed.length - 1] ^= 1;
    expect(() => openBytes(sealed)).toThrow();
  });
});
