import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { EXPLAIN, explain, meaningOf, type ExplainKind } from "@/lib/explain";
import { ALL_STEPS } from "@/lib/explain-steps";
import { BOT_STEPS } from "@/modules/bots/bots.steps";

describe("what you can do, and what happens next", () => {
  it("is known for every task a bot can show", () => {
    const dir = "src/modules/bots";
    const tasks = new Set<string>();
    for (const f of readdirSync(dir).filter((n) => /\.bots?\.ts$/.test(n)))
      for (const m of readFileSync(`${dir}/${f}`, "utf8").matchAll(/^\s+key: "(\w+)",$|\b(?:job|bill|add)\("(\w+)", /gm)) tasks.add(m[1] ?? m[2]);
    const known = new Set(Object.values(BOT_STEPS).flatMap((t) => Object.keys(t)));
    expect(tasks.size).toBeGreaterThan(20);
    expect([...tasks].filter((t) => !known.has(t))).toEqual([]);
  });

  it("belongs only to statuses that exist", () => {
    const wrong = Object.entries(ALL_STEPS).flatMap(([kind, keys]) => Object.keys(keys).filter((k) => !meaningOf(kind as ExplainKind, k)).map((k) => `${kind}: ${k}`));
    expect(wrong).toEqual([]);
    expect(Object.keys(EXPLAIN).length).toBeGreaterThan(10);
  });

  it("goes with the meaning on the label", () => {
    expect(explain("service", "r")).toMatchObject({ "data-explain-do": "Plan this vehicle first.", "data-explain-next": expect.stringContaining("green") });
    expect(explain("job", "CANCELLED")).not.toHaveProperty("data-explain-do");
  });
});
