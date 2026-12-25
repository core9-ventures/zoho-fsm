/** What a picture is called: on the Pictures page, and as its file name when it is downloaded. Pure. */

/** The label a file name speaks for ("LEA1234_after_2.jpg" is After), or null when it says nothing. */
export function labelFromName(fileName: string): string | null {
  const words = ` ${fileName.toLowerCase().replace(/[^a-z]+/g, " ")} `;
  if (/ (challan|delivery note|dc) /.test(words)) return "Delivery challan";
  if (/ (tamper|tampered|tampering|temper|tempering) /.test(words)) return "Tampering Evidence";
  const said = [
    / before /.test(words) && "Before",
    / after /.test(words) && "After",
    / during /.test(words) && "During",
  ].filter(Boolean) as string[];
  // "before and after" in one name says nothing certain.
  return said.length === 1 ? said[0] : null;
}

type Visit = { plate: string | null; type: string; date: Date | null };

const clean = (s: string) => s.replace(/[^\p{L}\p{N} -]+/gu, "").trim().replace(/\s+/g, "-");

/** "LEA-1234_2026-03-12_Service_After.jpg": the vehicle, the day, the work and the label. */
export function photoFileName(visit: Visit, category: string | null, fileName: string): string {
  const ext = /\.[a-z0-9]{2,5}$/i.exec(fileName)?.[0].toLowerCase() ?? "";
  const parts = [visit.plate || "No-vehicle", visit.date?.toISOString().slice(0, 10), visit.type, category]
    .map((p) => clean(p ?? ""))
    .filter(Boolean);
  return `${parts.join("_")}${ext}`;
}
