import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
import { chat } from "@/lib/ds/ai";
import { connectionDef, isInternal, mergeValues } from "@/modules/connections/connections.defs";

const ai = connectionDef("ai")!;
const saved = { LLM_BASE_URL: "https://ai.test/api", LLM_BASE_URL_2: "http://192.168.1.5:3007/api", LLM_MODEL: "m", LLM_API_KEY: "kept" };
const merge = (over: object) => mergeValues(ai, { ...saved, LLM_API_KEY: "", ...over }, saved);

describe("two addresses for the AI model", () => {
  it("keeps the key for the addresses it was saved with, also when they change places", () => {
    expect(merge({}).values.LLM_API_KEY).toBe("kept");
    expect(merge({ LLM_BASE_URL: saved.LLM_BASE_URL_2, LLM_BASE_URL_2: saved.LLM_BASE_URL }).values.LLM_API_KEY).toBe("kept");
    expect(merge({ LLM_BASE_URL_2: "" }).values.LLM_API_KEY).toBe("kept");
  });

  it("never sends a kept key to a new address", () => {
    expect(merge({ LLM_BASE_URL: "https://other.test/api" }).values.LLM_API_KEY).toBe("");
    expect(merge({ LLM_BASE_URL_2: "https://other.test/api" }).values.LLM_API_KEY).toBe("");
  });

  it("allows http only inside the office", () => {
    expect(merge({ LLM_BASE_URL_2: "http://8.8.8.8:3007/api" }).missing).toHaveProperty("LLM_BASE_URL_2");
    expect(merge({ LLM_BASE_URL: "http://ai.test/api" }).missing).toHaveProperty("LLM_BASE_URL");
    expect(merge({}).missing).toEqual({});
    expect(["http://10.0.0.1/x", "http://172.20.1.1", "http://localhost:1"].every(isInternal)).toBe(true);
    expect(["http://172.32.1.1", "http://10.evil.test", "http://1.10.0.1", "x"].some(isInternal)).toBe(false);
  });
});

describe("asking the model", () => {
  const answer = () => new Response(JSON.stringify({ choices: [{ message: { role: "assistant", content: "OK" } }] }));
  beforeEach(() => {
    vi.stubEnv("LLM_BASE_URL", "https://down.test/api");
    vi.stubEnv("LLM_BASE_URL_2", "http://192.168.1.5:3007/api");
    vi.stubEnv("LLM_MODEL", "m");
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("goes to the second address when the first is away, and then starts there", async () => {
    const asked: string[] = [];
    vi.stubGlobal("fetch", async (url: string) => {
      asked.push(new URL(url).hostname);
      if (url.includes("down")) throw new TypeError("fetch failed");
      return answer();
    });
    // mainOnly: both addresses are the same service, so pictures may go to either.
    for (let i = 0; i < 2; i++) expect((await chat([{ role: "user", content: "hi" }], undefined, "main", { mainOnly: true })).content).toBe("OK");
    expect(asked).toEqual(["down.test", "192.168.1.5", "192.168.1.5"]);
  });
});
