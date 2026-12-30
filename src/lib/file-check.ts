/**
 * Does a file hold what its type says? The type comes from the sender, so anybody can call a program "photo.jpg".
 * Pictures may be labelled as another kind of picture (phones do that), but not as something else.
 */
const starts = (b: Uint8Array, ...bytes: number[]) => bytes.every((x, i) => b[i] === x);
const text = (b: Uint8Array, from: number, to: number) => String.fromCharCode(...b.subarray(from, to));

const isPicture = (b: Uint8Array) =>
  starts(b, 0xff, 0xd8, 0xff) || starts(b, 0x89, 0x50, 0x4e, 0x47) || (text(b, 0, 4) === "RIFF" && text(b, 8, 12) === "WEBP") || text(b, 4, 8) === "ftyp";
const isMedia = (b: Uint8Array) =>
  /^(ftyp|moov|mdat|wide|free|skip)$/.test(text(b, 4, 8)) ||
  starts(b, 0x1a, 0x45, 0xdf, 0xa3) ||
  text(b, 0, 4) === "OggS" ||
  text(b, 0, 3) === "ID3" ||
  (b[0] === 0xff && (b[1] & 0xe0) === 0xe0);
/** Text has no empty bytes, unless Excel saved it as UTF-16. */
const isText = (b: Uint8Array) => starts(b, 0xff, 0xfe) || starts(b, 0xfe, 0xff) || !b.subarray(0, 4096).includes(0);

export function holdsWhatItSays(type: string, bytes: Uint8Array): boolean {
  if (type.startsWith("image/")) return isPicture(bytes);
  if (type.startsWith("video/") || type.startsWith("audio/")) return isMedia(bytes);
  if (type.startsWith("text/")) return isText(bytes);
  if (type === "application/pdf") return text(bytes, 0, 1024).includes("%PDF");
  // Word and Excel files are zip files.
  return starts(bytes, 0x50, 0x4b, 0x03, 0x04);
}
