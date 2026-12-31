import "server-only";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import type { InferenceSession, Tensor } from "onnxruntime-web";
import sharp from "sharp";
import { alike, changeOf, driverOf, FACE_SIZE, facesOf, FIND_SIZE, isClear, straighten, type Pixels, type Raw } from "./face.rules";
import type { FaceAnswer } from "./shift.rules";

/**
 * Is it the same driver in two pictures? Both models run inside this server: no picture and no result goes anywhere.
 * The numbers that describe a face exist only in memory while two pictures are compared. They are never saved or logged,
 * so nobody can be looked up by face, and no name is ever attached.
 */

const DIR = path.join(process.cwd(), "models", "face");
/** The fingerprints published by OpenCV. A file that was changed or swapped is not used. */
const FILES = {
  find: { name: "face_detection_yunet_2023mar.onnx", sha256: "8f2383e4dd3cfbb4553ea8718107fc0423210dc964f9f4280604804ed2552fa4" },
  tell: { name: "face_recognition_sface_2021dec.onnx", sha256: "0ba9fbfa01b5270c96627c4ef784da859931e02f04419c829e83484087c34e79" },
} as const;

/** For the page: false when this server was set up without the model files. */
export const facesReady = () => Object.values(FILES).every((f) => existsSync(path.join(DIR, f.name)));

export async function modelFile(f: { name: string; sha256: string }, dir = DIR): Promise<Uint8Array> {
  const data = await readFile(path.join(dir, f.name));
  if (createHash("sha256").update(data).digest("hex") !== f.sha256) throw new Error(`The face model ${f.name} is not the original file.`);
  return new Uint8Array(data);
}

type Models = { find: InferenceSession; tell: InferenceSession; tensor: (data: Float32Array, size: number) => Tensor };
let models: Promise<Models> | null = null;
/** Loaded at the first comparison, and only in the process that compares (the worker). */
function load(): Promise<Models> {
  models ??= (async () => {
    const ort = await import("onnxruntime-web");
    ort.env.wasm.numThreads = 1;
    ort.env.logLevel = "error";
    const open = async (f: { name: string; sha256: string }) => ort.InferenceSession.create(await modelFile(f), { logSeverityLevel: 3 });
    return { find: await open(FILES.find), tell: await open(FILES.tell), tensor: (data, size) => new ort.Tensor("float32", data, [1, 3, size, size]) };
  })();
  // A failed start is tried again next time.
  models.catch(() => (models = null));
  return models;
}

type Seen = { people: number; face: Float32Array | null };

/** The faces in one picture, and the numbers that describe the driver's face when it is clear. */
async function see(picture: Buffer): Promise<Seen> {
  const m = await load();
  const { data, info } = await sharp(picture, { limitInputPixels: 40_000_000 }).rotate().flatten().toColourspace("srgb").removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const p: Pixels = { data, width: info.width, height: info.height };
  const scale = FIND_SIZE / Math.max(p.width, p.height);
  const small = await sharp(data, { raw: { width: p.width, height: p.height, channels: 3 } })
    .resize(Math.max(1, Math.round(p.width * scale)), Math.max(1, Math.round(p.height * scale)), { fit: "fill" })
    .raw()
    .toBuffer({ resolveWithObject: true });
  // The detector wants blue, green, red; what the picture does not fill stays black.
  const input = new Float32Array(3 * FIND_SIZE * FIND_SIZE);
  for (let y = 0; y < small.info.height; y++)
    for (let x = 0; x < small.info.width; x++)
      for (let c = 0; c < 3; c++) input[(2 - c) * FIND_SIZE * FIND_SIZE + y * FIND_SIZE + x] = small.data[(y * small.info.width + x) * 3 + c];
  const found = await m.find.run({ [m.find.inputNames[0]]: m.tensor(input, FIND_SIZE) });
  const faces = facesOf(Object.fromEntries(Object.entries(found).map(([k, t]) => [k, t.data])) as Raw, scale);
  const driver = driverOf(faces);
  if (!driver || !isClear(driver)) return { people: faces.length, face: null };
  const told = await m.tell.run({ [m.tell.inputNames[0]]: m.tensor(straighten(p, driver.spots), FACE_SIZE) });
  return { people: faces.length, face: told[m.tell.outputNames[0]].data as Float32Array };
}

/** Compares the driver of the new picture with the driver of the earlier one. */
export async function compareDrivers(now: Buffer, before: Buffer | null): Promise<FaceAnswer> {
  const a = await see(now);
  if (!a.face) return { face: false, people: a.people, change: "UNSURE" };
  const b = before ? await see(before) : null;
  return { face: true, people: a.people, change: b?.face ? changeOf(alike(a.face, b.face)) : "UNSURE" };
}
