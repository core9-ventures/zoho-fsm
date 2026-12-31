/**
 * The arithmetic of the face comparison, without files or network, so it can be tested on its own. It follows OpenCV's
 * FaceDetectorYN (YuNet) and FaceRecognizerSF (SFace): the two models only give raw numbers.
 */

export type Pixels = { data: Uint8Array; width: number; height: number };
export type Spot = [x: number, y: number];
/** Right eye, left eye, nose, right and left corner of the mouth, as seen by the person in the picture. */
export type Face = { x: number; y: number; w: number; h: number; score: number; spots: Spot[] };

/** The detector takes pictures of this size only. */
export const FIND_SIZE = 640;
/** The recogniser takes a straightened face of this size only. */
export const FACE_SIZE = 112;
const MIN_SCORE = 0.8;
const OVERLAP = 0.3;
/** Smaller faces are too coarse to compare (pixels of the picture). */
const MIN_FACE = 40;

export type Raw = Record<string, Float32Array>;

const overlap = (a: Face, b: Face) => {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  if (w <= 0 || h <= 0) return 0;
  return (w * h) / (a.w * a.h + b.w * b.h - w * h);
};

/** The faces in the raw answer of the detector, in pixels of the picture before it was made smaller by `scale`. */
export function facesOf(raw: Raw, scale: number): Face[] {
  const all: Face[] = [];
  for (const step of [8, 16, 32]) {
    const cols = FIND_SIZE / step;
    const [cls, obj, box, kps] = ["cls", "obj", "bbox", "kps"].map((n) => raw[`${n}_${step}`]);
    for (let i = 0; i < cols * cols; i++) {
      const unit = (n: number) => Math.min(1, Math.max(0, n));
      const score = Math.sqrt(unit(cls[i]) * unit(obj[i]));
      if (score < MIN_SCORE) continue;
      const col = i % cols;
      const row = Math.floor(i / cols);
      const px = (n: number) => (n * step) / scale;
      const w = px(Math.exp(box[i * 4 + 2]));
      const h = px(Math.exp(box[i * 4 + 3]));
      all.push({
        x: px(col + box[i * 4]) - w / 2,
        y: px(row + box[i * 4 + 1]) - h / 2,
        w,
        h,
        score,
        spots: Array.from({ length: 5 }, (_, k): Spot => [px(col + kps[i * 10 + k * 2]), px(row + kps[i * 10 + k * 2 + 1])]),
      });
    }
  }
  const kept: Face[] = [];
  for (const f of all.sort((a, b) => b.score - a.score)) if (kept.every((k) => overlap(k, f) <= OVERLAP)) kept.push(f);
  return kept;
}

/** The camera looks at the driver, so the largest face is the driver's. */
export const driverOf = (faces: Face[]) => faces.reduce<Face | null>((a, f) => (!a || f.w * f.h > a.w * a.h ? f : a), null);

/** Large enough, and turned to the camera: the nose is between the eyes. */
export function isClear(f: Face): boolean {
  const [[rx, ry], [lx, ly], [nx, ny]] = f.spots;
  const dx = lx - rx;
  const dy = ly - ry;
  const long = dx * dx + dy * dy;
  if (Math.min(f.w, f.h) < MIN_FACE || !long) return false;
  const nose = ((nx - rx) * dx + (ny - ry) * dy) / long;
  return nose >= 0.15 && nose <= 0.85;
}

/** Where the five spots of a straightened face are. */
const TARGET: Spot[] = [
  [38.2946, 51.6963],
  [73.5318, 51.5014],
  [56.0252, 71.7366],
  [41.5493, 92.3655],
  [70.7299, 92.2041],
];

/** Turns, sizes and moves the face so that its spots fall on the target (least squares), as input for the recogniser. */
export function straighten(p: Pixels, spots: Spot[]): Float32Array {
  const mean = (l: Spot[], k: 0 | 1) => l.reduce((n, s) => n + s[k], 0) / l.length;
  const [tx, ty, sx, sy] = [mean(TARGET, 0), mean(TARGET, 1), mean(spots, 0), mean(spots, 1)];
  let a = 0;
  let b = 0;
  let size = 0;
  // From the target back to the picture, because every pixel of the target is looked up in the picture.
  TARGET.forEach(([x, y], i) => {
    const [u, v, s, t] = [x - tx, y - ty, spots[i][0] - sx, spots[i][1] - sy];
    a += u * s + v * t;
    b += u * t - v * s;
    size += u * u + v * v;
  });
  a /= size;
  b /= size;
  const out = new Float32Array(3 * FACE_SIZE * FACE_SIZE);
  const at = (x: number, y: number, c: number) => (x < 0 || y < 0 || x >= p.width || y >= p.height ? 0 : p.data[(y * p.width + x) * 3 + c]);
  for (let y = 0; y < FACE_SIZE; y++)
    for (let x = 0; x < FACE_SIZE; x++) {
      const px = a * (x - tx) - b * (y - ty) + sx;
      const py = b * (x - tx) + a * (y - ty) + sy;
      const x0 = Math.floor(px);
      const y0 = Math.floor(py);
      const [fx, fy] = [px - x0, py - y0];
      for (let c = 0; c < 3; c++)
        out[c * FACE_SIZE * FACE_SIZE + y * FACE_SIZE + x] =
          (at(x0, y0, c) * (1 - fx) + at(x0 + 1, y0, c) * fx) * (1 - fy) + (at(x0, y0 + 1, c) * (1 - fx) + at(x0 + 1, y0 + 1, c) * fx) * fy;
    }
  return out;
}

/** How alike two faces are: 1 is the same picture, around 0 is another person. */
export function alike(a: Float32Array, b: Float32Array): number {
  let [ab, aa, bb] = [0, 0, 0];
  for (let i = 0; i < a.length; i++) {
    ab += a[i] * b[i];
    aa += a[i] * a[i];
    bb += b[i] * b[i];
  }
  return aa && bb ? ab / Math.sqrt(aa * bb) : 0;
}

/**
 * OpenCV calls two faces the same from 0.363 on. A wrong answer here blames a driver or hides a missed change, so the
 * band around that line stays "not clear" and a person decides.
 */
export const SAME_FROM = 0.5;
export const OTHER_TO = 0.25;
export const changeOf = (n: number) => (n >= SAME_FROM ? "SAME" : n <= OTHER_TO ? "CHANGED" : "UNSURE");
