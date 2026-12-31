/**
 * Folders of old pictures: the vehicle, the label and the day are read from the folder and file names, such as
 * "JW-1234/Before/12-05-2024 front.jpg". Pure, so it is unit-tested and also safe in the browser.
 */

/** Old pictures hang on the vehicle, not on a visit: no visit is made up, so nothing changes in the visit counts or the billing. */
export const OLD_PICTURE = "VEHICLE_PICTURE";
export const MAX_OLD_PICTURES = 5000;

const TYPES: Record<string, string> = { jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp", heic: "image/heic" };
/** The type by the file name: browsers often give none for HEIC. */
export const pictureType = (name: string) => TYPES[/\.([a-z]+)$/i.exec(name)?.[1].toLowerCase() ?? ""] ?? null;

/** A plate without spaces and dashes. */
export const plateKey = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, "");

/** The known vehicle a name holds: "JW-1234 before" and "jw 1234" both give JW1234. Whole words only, the longest first. */
function vehicleIn(text: string, known: ReadonlyMap<string, string>) {
  const words = text.toUpperCase().split(/[^A-Z0-9]+/).filter(Boolean);
  for (let size = Math.min(4, words.length); size > 0; size--)
    for (let i = 0; i + size <= words.length; i++) {
      const vid = known.get(words.slice(i, i + size).join(""));
      if (vid) return vid;
    }
  return null;
}

function labelIn(text: string) {
  const found = [
    /challan|delivery\s*note/i.test(text) && "Delivery challan",
    /tamper/i.test(text) && "Tampering Evidence",
    /before/i.test(text) && "Before",
    /after/i.test(text) && "After",
    /\bduring\b/i.test(text) && "During",
  ].filter((x): x is string => !!x);
  // "Before and after" says nothing about one picture.
  return found.length === 1 ? found[0] : null;
}

function dayIn(text: string) {
  const a = /(?<!\d)(20\d\d)[-._ ]?(\d{2})[-._ ]?(\d{2})(?!\d)/.exec(text);
  const b = /(?<!\d)(\d{1,2})[-._ ](\d{1,2})[-._ ](20\d\d)(?!\d)/.exec(text);
  const day = a ? `${a[1]}-${a[2]}-${a[3]}` : b ? `${b[3]}-${b[2].padStart(2, "0")}-${b[1].padStart(2, "0")}` : "";
  const d = new Date(`${day}T00:00:00Z`);
  return day && !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === day ? day : null;
}

export type OldPicture = { vid: string | null; category: string | null; date: string | null; name: string };

/**
 * `known`: plate without spaces and dashes -> vehicle. The name closest to the picture wins. `pick.vid`: the vehicle a
 * person chose, which counts before the names. `pick.size`: phones call many pictures "image.jpg", so a single picture
 * also carries its size in its name; a folder keeps such names apart by itself.
 */
export function readOldPicture(path: string, known: ReadonlyMap<string, string>, pick: { vid?: string | null; size?: number } = {}): OldPicture {
  const parts = path.split(/[\\/]/).filter(Boolean);
  const file = parts.pop() ?? "";
  const near = [file.replace(/\.[^.]+$/, ""), ...parts.reverse()];
  const first = <T>(read: (s: string) => T | null) => near.reduce<T | null>((hit, s) => hit ?? read(s), null);
  const vid = pick.vid || first((s) => vehicleIn(s, known));
  const at = vid ? near.findIndex((s) => vehicleIn(s, known) === vid) : -1;
  // Everything below the vehicle's folder names the picture, so the same folder uploaded twice is noticed.
  const below = (at < 0 && pick.vid ? near.slice(1) : near.slice(1, Math.max(1, at))).reverse();
  const single = pick.size && ((at < 0 && pick.vid) || near.length === 1);
  const named = single ? file.replace(/(\.[^.]+)?$/, (end) => ` (${pick.size})${end}`) : file;
  const date = first(dayIn);
  const own = [...below, named].join(" - ");
  return { vid, category: first(labelIn), date, name: (date ? `${date} ${own}` : own).slice(-190) };
}

/** The day an old picture was taken, from the name it is stored under. */
export const oldPictureDay = (name: string) => /^(20\d\d-\d\d-\d\d) /.exec(name)?.[1] ?? null;
export const plateKeys = (cars: { id: string; plate: string }[]) => new Map(cars.map((v) => [plateKey(v.plate), v.id] as const).filter(([k]) => k.length > 3));
