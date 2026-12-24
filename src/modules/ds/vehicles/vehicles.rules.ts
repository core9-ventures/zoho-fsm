/** Plate → the portal's vehicle id (legacy core.js norm(): letters and digits only, upper case). */
export const plateId = (plate: string) => plate.toUpperCase().replace(/[^A-Z0-9]/g, "");

/** Plates pasted one per line (or separated by commas, semicolons or tabs) → unique vehicle ids, in order. */
export function parsePlates(text: string): string[] {
  const out: string[] = [];
  for (const part of text.split(/[\n\r,;\t]+/)) {
    const code = plateId(part);
    if (code && !out.includes(code)) out.push(code);
  }
  return out;
}

/**
 * The id a deleted row keeps, so the plate, serial or record id is free to be used again (the database allows each
 * only once per client, deleted rows included).
 */
export const deletedId = (id: string, at: Date) => `${id}~deleted-${at.getTime().toString(36)}`;
