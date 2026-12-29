/** What a stranger could try: a false address, a trick link, a formula in a name, a program called photo.jpg. */
import { describe, expect, it } from "vitest";
import { csvCell } from "@/lib/csv";
import { holdsWhatItSays } from "@/lib/file-check";
import { clientIp, forgive, rateLimit } from "@/lib/rate-limit";
import { safePath } from "@/lib/safe-path";

const bytes = (s: string) => new Uint8Array(Buffer.from(s, "latin1"));

describe("the caller's address", () => {
  it("cannot be invented by the caller", () => {
    const h = (x: Record<string, string>) => clientIp(new Headers(x));
    expect(h({ "x-forwarded-for": "1.2.3.4, 9.9.9.9" })).toBe("9.9.9.9");
    expect(h({ "x-forwarded-for": "1.2.3.4, 9.9.9.9", "x-real-ip": "9.9.9.9" })).toBe("9.9.9.9");
    expect(h({})).toBe("unknown");
  });

  it("starts counting again after the right password", () => {
    const one = { key: "t:forgive", limit: 1, windowMs: 60_000 };
    rateLimit(one);
    expect(() => rateLimit(one)).toThrow();
    forgive(one.key);
    expect(() => rateLimit(one)).not.toThrow();
  });
});

describe("the page after signing in", () => {
  it("is always a page of this app", () => {
    for (const bad of ["//evil.com", "/\\evil.com", "/\\/evil.com", "/\t/evil.com", "https://evil.com", "javascript:alert(1)", ""]) expect(safePath(bad), bad).toBe("/");
    expect(safePath("/ds/fleet?rag=r#top")).toBe("/ds/fleet?rag=r#top");
  });
});

describe("a CSV cell", () => {
  it("never runs as a formula", () => {
    expect(csvCell('=HYPERLINK("http://evil.com")')).toBe(`"'=HYPERLINK(""http://evil.com"")"`);
    expect(csvCell("@SUM(1)")).toBe("'@SUM(1)");
    expect(csvCell("-2+3+cmd|' /C calc'!A0")).toMatch(/^'-/);
  });

  it("leaves numbers, phones and plain text alone", () => {
    for (const s of ["-12.5", "+92 300 1234567", "ABC-123", "-"]) expect(csvCell(s)).toBe(s);
    expect(csvCell(null)).toBe("");
    expect(csvCell('a "b", c')).toBe('"a ""b"", c"');
  });
});

describe("an uploaded file", () => {
  it("must hold what its type says", () => {
    const program = bytes("MZ\x90\x00\x03\x00\x00\x00");
    for (const type of ["image/jpeg", "image/heic", "video/mp4", "audio/webm", "application/pdf", "text/plain", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"]) expect(holdsWhatItSays(type, program), type).toBe(false);
    expect(holdsWhatItSays("image/png", bytes("<svg onload=alert(1)>"))).toBe(false);
    expect(holdsWhatItSays("application/pdf", bytes("<script>alert(1)</script>"))).toBe(false);
  });

  it("is accepted when it is real", () => {
    expect(holdsWhatItSays("image/jpeg", bytes("\xff\xd8\xff\xe0"))).toBe(true);
    // Phones sometimes name a HEIC picture ".jpg".
    expect(holdsWhatItSays("image/jpeg", bytes("\x00\x00\x00\x18ftypheic"))).toBe(true);
    expect(holdsWhatItSays("video/quicktime", bytes("\x00\x00\x00\x14ftypqt  "))).toBe(true);
    expect(holdsWhatItSays("audio/webm", bytes("\x1a\x45\xdf\xa3"))).toBe(true);
    expect(holdsWhatItSays("application/pdf", bytes("%PDF-1.7"))).toBe(true);
    expect(holdsWhatItSays("text/csv", bytes("a,b\n1,2"))).toBe(true);
  });
});
