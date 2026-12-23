/**
 * Reads a screenshot of the iVehicle app's main screen (the "Data" tab) sent in the ND chat. Runs on our own server,
 * with no outside service and no AI:
 *  - Text (card names, licence plate, Equipment No, Phone) by Tesseract OCR (tesseract.js, English data bundled in
 *    node_modules/@tesseract.js-data/eng, so nothing is downloaded).
 *  - The four ticks (GPS location, Network status, Recording, Platform Connection) by colour: the green circle to the
 *    right of each card's name, found with sharp. A tick that is not green, or a card that cannot be read, is not OK.
 * The screenshot is enlarged first: Tesseract reads small phone text badly.
 */
import { join } from "node:path";
import sharp from "sharp";

export type IVehicleTickKey = "GPS" | "NETWORK" | "RECORDING" | "PLATFORM";

export type IVehicleTick = {
  key: IVehicleTickKey;
  label: string;
  /** true: green tick; false: no green tick next to the card's name; null: the card's name could not be read. */
  ok: boolean | null;
};

export type IVehicleRead =
  | { isIVehicle: false }
  | {
      isIVehicle: true;
      ticks: IVehicleTick[];
      /** The licence plate under "License plate" ("JZ-8115"), null when it could not be read. */
      plate: string | null;
      /** The device number (Equipment No, or Phone when that is the long number), digits only. */
      deviceId: string | null;
      /** "COR-" and the last 4 digits of the device number ("COR-3501"). */
      corCode: string | null;
    };

export const IVEHICLE_TICKS: { key: IVehicleTickKey; label: string; match: RegExp }[] = [
  { key: "GPS", label: "GPS location", match: /^gps/i },
  { key: "NETWORK", label: "Network status", match: /^network/i },
  { key: "RECORDING", label: "Recording", match: /^recording/i },
  { key: "PLATFORM", label: "Platform Connection", match: /^platform/i },
];

/** An OCR line with its box, in the enlarged image's pixels (and its words with their boxes, when known). */
export type OcrLine = {
  text: string;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  words?: { text: string; x0: number; y0: number; x1: number; y1: number }[];
};

/** Enlarge small screenshots to about this width before reading. */
const READ_WIDTH = 1400;

/** "jz 8115", "JZ—8115", "COR-26I5" → "JZ-8115" / "COR-2615"; null when it is not plate-shaped. */
export function plateOf(text: string): string | null {
  const m = text
    .toUpperCase()
    .replace(/[–—_.=~]/g, "-")
    .match(/\b([A-Z]{1,4})\s*-?\s*([0-9OILSB]{2,5})\b/);
  // At least two real digits: "SOIL" or "STOP" are words, not plates.
  if (!m || (m[2].match(/\d/g) ?? []).length < 2) return null;
  const digits = m[2].replace(/O/g, "0").replace(/[IL]/g, "1").replace(/S/g, "5").replace(/B/g, "8");
  return /^\d+$/.test(digits) ? `${m[1]}-${digits}` : null;
}

/** The long device number in a text ("9671526073501", "6715 2511 2615"), or null. */
export function deviceIdOf(text: string): string | null {
  const runs = (text.match(/\d[\d ]{8,18}\d/g) ?? []).map((r) => r.replace(/\s/g, "")).filter((r) => r.length >= 10 && r.length <= 16);
  return runs.sort((a, b) => b.length - a.length)[0] ?? null;
}

const centreY = (l: OcrLine) => (l.y0 + l.y1) / 2;
const height = (l: OcrLine) => Math.max(1, l.y1 - l.y0);

/** The value shown under a header label ("License plate" → the line just below it, in the same column). */
function valueBelow(lines: OcrLine[], label: OcrLine, read: (text: string) => string | null): string | null {
  const h = height(label);
  const below = lines
    .filter((l) => l !== label && l.y0 >= label.y0 + h * 0.5 && l.y0 <= label.y1 + h * 4)
    .filter((l) => l.x1 >= label.x0 - h * 3 && l.x0 <= label.x1 + h * 3)
    .sort((a, b) => a.y0 - b.y0);
  for (const l of below) {
    const v = read(l.text);
    if (v) return v;
  }
  return null;
}

/** Pieces of text on the same row and next to each other as one line ("JZ" + "8115" → "JZ 8115"). */
export function joinRows(lines: OcrLine[]): OcrLine[] {
  const out: OcrLine[] = [];
  for (const l of [...lines].sort((a, b) => a.x0 - b.x0)) {
    const h = height(l);
    const row = out.find((o) => {
      const oh = Math.max(height(o), h);
      return Math.abs(centreY(o) - centreY(l)) < oh * 0.6 && l.x0 >= o.x1 - oh * 0.3 && l.x0 - o.x1 < oh * 1.5;
    });
    if (row) Object.assign(row, { text: `${row.text} ${l.text}`, x1: l.x1, y0: Math.min(row.y0, l.y0), y1: Math.max(row.y1, l.y1) });
    else out.push({ ...l });
  }
  return out;
}

/**
 * The licence plate and device number in the header (above `headerBottom`). By their labels when the labels were
 * read; otherwise by place: the plate is on the right half of the header, the device number is the long number.
 */
export function headerValues(lines: OcrLine[], width: number, headerBottom: number): { plate: string | null; deviceId: string | null } {
  const words = joinRows(lines).map((l) => ({ ...l, plain: l.text.trim().replace(/^[^A-Za-z]+/, "") }));
  const top = words.filter((l) => l.y1 <= headerBottom).sort((a, b) => a.y0 - b.y0);
  const plateLabel = top.find((l) => /licen[cs]e|plate/i.test(l.text));
  const equipmentLabel = top.find((l) => /equipment/i.test(l.text));
  const phoneLabel = top.find((l) => /^phone/i.test(l.plain));
  const plate =
    (plateLabel && valueBelow(top, plateLabel, plateOf)) ||
    top.filter((l) => (l.x0 + l.x1) / 2 > width / 2).map((l) => plateOf(l.text)).find(Boolean) ||
    null;
  const deviceId =
    (equipmentLabel && valueBelow(top, equipmentLabel, deviceIdOf)) ||
    (phoneLabel && valueBelow(top, phoneLabel, deviceIdOf)) ||
    deviceIdOf(top.map((l) => l.text).join("\n"));
  return { plate, deviceId };
}

/**
 * Reads the OCR lines and the image's colours (RGB, `width` × `height`; the header ends at `headerBottom`). Kept apart
 * from the OCR so it can be tested with made-up lines.
 */
export function readLines(lines: OcrLine[], rgb: Buffer, width: number, imgHeight: number, headerBottom = imgHeight * 0.35): IVehicleRead {
  const plainOf = (text: string) => text.trim().replace(/^[^A-Za-z]+/, "");
  const words = lines.map((l) => ({ ...l, plain: plainOf(l.text) }));
  // A card's name starts a line; or, when OCR joined two cards of a row into one line ("GPS location © Network
  // status"), it is one of the line's words, and its box starts at that word.
  const labelOf = (t: (typeof IVEHICLE_TICKS)[number]) =>
    words.find((l) => t.match.test(l.plain)) ??
    lines.flatMap((l) => l.words ?? []).find((w) => t.match.test(plainOf(w.text)));
  const labels = IVEHICLE_TICKS.map((t) => ({ tick: t, line: labelOf(t) }));
  const found = labels.filter((l) => l.line).length;
  const header = words.some((l) => /licen[cs]e|plate|equipment/i.test(l.text));
  if (found < 3 && !(found >= 2 && header)) return { isIVehicle: false };

  const ticks: IVehicleTick[] = labels.map(({ tick, line }) => {
    if (!line) return { key: tick.key, label: tick.label, ok: null };
    const h = height(line);
    // The tick sits to the right of the card's name, at the end of the card: search from the name (OCR sometimes
    // reads the tick as a letter of the name) to the middle of the screen for the left cards and to the edge for the
    // right ones. The card's own icon, left of the name, is blue.
    const right = (line.x0 + line.x1) / 2 < width / 2 ? width / 2 : width;
    const box = {
      x0: Math.round(line.x0),
      x1: Math.round(Math.min(right, width)),
      y0: Math.round(Math.max(0, centreY(line) - h * 1.6)),
      y1: Math.round(Math.min(imgHeight, centreY(line) + h * 1.6)),
    };
    return { key: tick.key, label: tick.label, ok: greenPixels(rgb, width, box) >= h * h * 0.25 };
  });

  const { plate, deviceId } = headerValues(lines, width, headerBottom);
  return { isIVehicle: true, ticks, plate, deviceId, corCode: deviceId ? `COR-${deviceId.slice(-4)}` : null };
}

/** How many pixels in the box are the iVehicle tick's green. */
function greenPixels(rgb: Buffer, width: number, box: { x0: number; x1: number; y0: number; y1: number }): number {
  let n = 0;
  for (let y = box.y0; y < box.y1; y++) {
    for (let x = box.x0; x < box.x1; x++) {
      const i = (y * width + x) * 3;
      const r = rgb[i], g = rgb[i + 1], b = rgb[i + 2];
      const max = Math.max(r, g, b);
      const min = Math.min(r, g, b);
      if (max < 110 || max !== g || max - min < 60) continue; // dark, not green-led, or grey
      // Hue of green (about 100°–170°): green well above red, and blue not far above red.
      if (g - r > 50 && b - r < 70 && g - b > 30) n++;
    }
  }
  return n;
}

// ---- Tesseract: one worker for the whole server, started on first use and stopped after 10 idle minutes. ----

type TessWorker = Awaited<ReturnType<typeof import("tesseract.js").createWorker>>;
const g = globalThis as unknown as { __ndOcrV2?: { worker: Promise<TessWorker>; idle?: NodeJS.Timeout } };

async function ocrWorker(): Promise<TessWorker> {
  if (!g.__ndOcrV2) {
    const worker = (async () => {
      const { createWorker, OEM, PSM } = await import("tesseract.js");
      const w = await createWorker("eng", OEM.LSTM_ONLY, {
        // The small, accurate English data (about 3 MB) of the @tesseract.js-data/eng package, read from disk.
        langPath: join(process.cwd(), "node_modules", "@tesseract.js-data", "eng", "4.0.0_best_int"),
        gzip: true,
        cacheMethod: "none",
      });
      await w.setParameters({ tessedit_pageseg_mode: PSM.SPARSE_TEXT });
      return w;
    })();
    g.__ndOcrV2 = { worker };
    worker.catch(() => (g.__ndOcrV2 = undefined));
  }
  const state = g.__ndOcrV2;
  if (state.idle) clearTimeout(state.idle);
  state.idle = setTimeout(() => {
    if (g.__ndOcrV2 !== state) return;
    g.__ndOcrV2 = undefined;
    void state.worker.then((w) => w.terminate()).catch(() => undefined);
  }, 10 * 60_000);
  state.idle.unref?.();
  return state.worker;
}

/** OCR that takes longer than this is stuck: the worker is dropped (the next photo starts a new one) and this fails. */
const OCR_LIMIT_MS = 30_000;

function timed<T>(p: Promise<T>, what: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      const stuck = g.__ndOcrV2;
      g.__ndOcrV2 = undefined;
      void stuck?.worker.then((w) => w.terminate()).catch(() => undefined);
      reject(new Error(`OCR did not ${what} within ${OCR_LIMIT_MS / 1000} s`));
    }, OCR_LIMIT_MS);
    p.then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      (e) => {
        clearTimeout(timer);
        reject(e);
      },
    );
  });
}

/** Reads an image. Not an iVehicle main screen (or not an image at all) → `{ isIVehicle: false }`. */
export async function readIVehicleScreen(image: Buffer): Promise<IVehicleRead> {
  const base = sharp(image, { failOn: "none" }).rotate();
  const meta = await base.metadata();
  if (!meta.width || !meta.height) return { isIVehicle: false };
  const scale = meta.width < READ_WIDTH ? READ_WIDTH / meta.width : 1;
  const width = Math.round(meta.width * scale);
  const sized = base.clone().resize({ width, kernel: "lanczos3" }).removeAlpha();
  const { data: rgb, info } = await sized.clone().raw().toBuffer({ resolveWithObject: true });
  const grey = await sized.clone().greyscale().normalise().png().toBuffer();

  const worker = await timed(ocrWorker(), "start");
  const ocr = async (png: Buffer, dy = 0): Promise<OcrLine[]> => {
    const { data } = await timed(worker.recognize(png, {}, { blocks: true }), "read");
    return (data.blocks ?? [])
      .flatMap((b) =>
        b.paragraphs.flatMap((p) =>
          p.lines.map((l) => ({
            text: l.text.trim(),
            ...l.bbox,
            words: l.words.map((w) => ({ text: w.text, x0: w.bbox.x0, x1: w.bbox.x1, y0: w.bbox.y0 + dy, y1: w.bbox.y1 + dy })),
          })),
        ),
      )
      .filter((l) => l.text)
      .map((l) => ({ ...l, y0: l.y0 + dy, y1: l.y1 + dy }));
  };
  const strip = headerStrip(rgb, info.width, info.height);
  const headerBottom = strip?.y1 ?? info.height * 0.35;
  const read = readLines(await ocr(grey), rgb, info.width, info.height, headerBottom);
  if (!read.isIVehicle || (read.plate && read.deviceId) || !strip) return read;
  // The header (licence plate, Equipment No, Phone) is white text on a blue picture, which Tesseract often misses:
  // read that strip again as dark text on light, and fill in what the first read did not find.
  const stripLines = await ocr(await whiteTextAsBlack(rgb, info.width, strip), strip.y0);
  const again = headerValues(stripLines, info.width, headerBottom);
  const plate = read.plate ?? again.plate;
  const deviceId = read.deviceId ?? again.deviceId;
  return { ...read, plate, deviceId, corCode: deviceId ? `COR-${deviceId.slice(-4)}` : null };
}

/** The blue header at the top: the rows from the first mostly blue row until blue stops. */
function headerStrip(rgb: Buffer, width: number, imgHeight: number): { y0: number; y1: number } | null {
  const blueShare = (y: number) => {
    let n = 0;
    for (let x = 0; x < width; x += 2) {
      const i = (y * width + x) * 3;
      if (rgb[i + 2] > 150 && rgb[i + 2] - rgb[i] > 50) n++;
    }
    return n / Math.ceil(width / 2);
  };
  let y0 = -1;
  for (let y = 0; y < imgHeight * 0.4; y++)
    if (blueShare(y) > 0.4) {
      y0 = y;
      break;
    }
  if (y0 < 0) return null;
  let y1 = y0;
  while (y1 < imgHeight * 0.6 && blueShare(y1) > 0.1) y1++;
  return y1 - y0 > 40 ? { y0, y1 } : null;
}

/**
 * The strip as dark text on a light background: each pixel's lowest colour, inverted. White text stays high in all
 * three colours and the blue picture is low in red, so the text comes out dark and whole (a hard black/white cut
 * breaks the thin header letters).
 */
function whiteTextAsBlack(rgb: Buffer, width: number, strip: { y0: number; y1: number }): Promise<Buffer> {
  const h = strip.y1 - strip.y0;
  const out = Buffer.alloc(width * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < width; x++) {
      const i = ((y + strip.y0) * width + x) * 3;
      out[y * width + x] = 255 - Math.min(rgb[i], rgb[i + 1], rgb[i + 2]);
    }
  return sharp(out, { raw: { width, height: h, channels: 1 } }).normalise().png().toBuffer();
}
