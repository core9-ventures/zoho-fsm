import { describe, expect, it } from "vitest";
import { turns } from "@/lib/turns";

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe("turns", () => {
  it("never does more than the limit at the same time, and does everything", async () => {
    const turn = turns(3);
    let now = 0;
    let most = 0;
    const done = await Promise.all(
      Array.from({ length: 20 }, (_, i) =>
        turn(async () => {
          most = Math.max(most, ++now);
          await wait(2);
          now--;
          return i;
        }),
      ),
    );
    expect(most).toBe(3);
    expect(done).toHaveLength(20);
  });

  it("gives the place back when the work fails", async () => {
    const turn = turns(1);
    await expect(turn(() => Promise.reject(new Error("no")))).rejects.toThrow("no");
    await expect(turn(async () => "yes")).resolves.toBe("yes");
  });
});
