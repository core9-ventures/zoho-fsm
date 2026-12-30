/**
 * One cell of a CSV file. Excel runs a cell that starts with = + - or @ as a formula, so a name like "=HYPERLINK(...)"
 * gets a quote mark in front and stays text. Plain numbers and phone numbers are left as they are.
 */
export function csvCell(value: unknown): string {
  let s = String(value ?? "");
  if (/^[=+\-@\t\r]/.test(s) && !/^[+-]?[\d\s.,()-]*$/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
