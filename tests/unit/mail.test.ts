/** Email through Zoho, with a made-up Zoho. */
import { afterEach, describe, expect, it, vi } from "vitest";
import { checkMail, mailSettings, sendMail } from "@/lib/mail";

vi.mock("@/lib/logger", () => ({ logger: { warn: vi.fn(), info: vi.fn(), error: vi.fn() } }));
const env = { MAIL_API_URL: "https://mail.test/v1.1/email", MAIL_API_KEY: "Zoho-enczapikey abc", MAIL_FROM: "reports@core9.test" };
const zoho = (status: number, body: object) => {
  const f = vi.fn<(url: string, init: RequestInit) => Promise<Response>>(async () => new Response(JSON.stringify(body), { status }));
  vi.stubGlobal("fetch", f);
  return f;
};
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});
const set = () => Object.entries(env).forEach(([k, v]) => vi.stubEnv(k, v));

describe("mail", () => {
  it("sends the report with its file", async () => {
    set();
    const f = zoho(201, { message: "OK" });
    await sendMail({ to: ["a@x.test"], subject: "S", html: "<p>H</p>", file: { name: "f.xlsx", content: Buffer.from("PK") } });
    const init = f.mock.calls[0][1];
    expect(new Headers(init.headers).get("Authorization")).toBe("Zoho-enczapikey abc");
    expect(JSON.parse(String(init.body))).toMatchObject({
      from: { address: env.MAIL_FROM },
      to: [{ email_address: { address: "a@x.test" } }],
      attachments: [{ name: "f.xlsx", content: "UEs=" }],
    });
  });

  it("says in plain words what is wrong, and when it may have gone out", async () => {
    set();
    zoho(400, { error: { code: "TM_4001", details: [{ code: "SM_111" }] } });
    await expect(sendMail({ to: ["a@x.test"], subject: "S", html: "" })).rejects.toMatchObject({ message: expect.stringContaining("domain"), maybeSent: false });
    vi.stubGlobal("fetch", async () => Promise.reject(new Error("timeout")));
    await expect(sendMail({ to: ["a@x.test"], subject: "S", html: "" })).rejects.toMatchObject({ maybeSent: true });
  });

  it("checks the login with an empty request, never over http", async () => {
    const s = mailSettings(env)!;
    const f = zoho(400, { error: { code: "TM_3201", message: "error" } });
    await checkMail(s);
    expect(f.mock.calls[0][1].body).toBe("{}");
    zoho(500, { error: { details: [{ code: "SERR_157" }] } });
    await expect(checkMail(s)).rejects.toThrow("refused the key");
    await expect(checkMail({ ...s, url: "http://mail.test" })).rejects.toThrow("https");
  });
});
