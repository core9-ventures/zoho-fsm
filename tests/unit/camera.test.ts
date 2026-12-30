/** The camera bot's rules: reading the AI's answer, choosing pictures, and the query for the ADMS databases. */
import { describe, expect, it } from "vitest";
import { assertReadOnly } from "@/modules/ds/integrations/hetu-sql";
import { fileUrl, pickShots, readAnswer, type Shot } from "@/modules/tower/camera.rules";
import { admsShotsSql } from "@/modules/tower/camera.source";

const say = (o: object) => JSON.stringify({ view: "road", state: "MISALIGNED", sure: 90, reason: "Mostly sky.", ...o });

describe("camera bot", () => {
  it("reads the answer, also after thinking aloud, and never makes a fault of a guess", () => {
    expect(readAnswer(`<think>{"state":"OK"} maybe</think>\n\`\`\`json\n${say({})}\n\`\`\``)).toEqual({ view: "road", state: "MISALIGNED", reason: "Mostly sky." });
    expect(readAnswer(say({ sure: 40 }))?.state).toBe("UNCLEAR");
    expect(readAnswer(say({ state: "OK", sure: 40 }))?.state).toBe("OK");
    expect(readAnswer(say({ state: "BROKEN" }))).toBeNull();
    expect(readAnswer("The camera looks fine.")).toBeNull();
  });

  it("takes the newest pictures of different moments per camera, and a video only without pictures", () => {
    const s = (channel: number, at: string, video = false): Shot => ({ channel, at, path: `${channel}${at}`, video });
    const picked = pickShots([s(1, "08"), s(1, "11"), s(1, "11"), s(1, "10"), s(1, "09"), s(1, "12", true), s(2, "07", true)]);
    expect(picked.get(1)?.map((x) => x.at)).toEqual(["11", "10", "09"]);
    expect(picked.get(2)?.map((x) => x.video)).toEqual([true]);
  });

  it("builds web addresses only", () => {
    expect(fileUrl("https://files.test", "ftp/a b/1.jpg")).toBe("https://files.test/ftp/a%20b/1.jpg");
    expect(fileUrl("https://files.test/x", "/ftp/1.jpg")).toBe("https://files.test/x/ftp/1.jpg");
    expect(fileUrl("https://files.test", "file:///etc/passwd")).toBeNull();
    expect(fileUrl("", "ftp/1.jpg")).toBeNull();
  });

  it("asks the databases with a read-only query, and only when it knows the columns", () => {
    const sql = admsShotsSql(["AlarmNo", "filepath", "ChannelNum", "x; DROP TABLE y"])!;
    expect(() => assertReadOnly(sql)).not.toThrow();
    expect(sql).toContain("f.FilePath");
    expect(sql).not.toContain("DROP");
    expect(admsShotsSql(["AlarmNo", "Something"])).toBeNull();
  });
});
