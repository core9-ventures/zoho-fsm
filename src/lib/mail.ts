import "server-only";
import { logger } from "./logger";
import { withSaved } from "./saved-settings";

/** Sends email through Zoho ZeptoMail, Zoho's service for automatic emails. The key comes from Settings, Connections. */
export type MailSettings = { url: string; key: string; from: string };
export type Mail = { to: string[]; subject: string; html: string; file?: { name: string; content: Buffer } };

const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

/** `maybeSent`: no answer came back, so the email may have gone out. It must not be sent again by itself. */
export class MailError extends Error {
  constructor(
    message: string,
    readonly maybeSent = false,
  ) {
    super(message);
  }
}

export function mailSettings(e: Record<string, string | undefined> = withSaved(process.env)): MailSettings | null {
  const { MAIL_API_URL: url, MAIL_API_KEY: key, MAIL_FROM: from } = e;
  // Zoho shows the key with the word that goes before it: both ways of copying it work.
  return url && key && from ? { url, key: key.replace(/^Zoho-enczapikey\s+/i, ""), from } : null;
}

async function call(s: MailSettings, body: object): Promise<{ ok: boolean; status: number; answer: string }> {
  if (!/^https:\/\//i.test(s.url)) throw new MailError("The address must start with https, so the key travels protected.");
  const r = await fetch(s.url, {
    method: "POST",
    headers: { Authorization: `Zoho-enczapikey ${s.key}`, "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(60_000),
  }).catch(() => {
    throw new MailError("Zoho gave no answer, so the email may or may not have been sent.", true);
  });
  return { ok: r.ok, status: r.status, answer: await r.text().catch(() => "") };
}

/** What Zoho's error codes mean, in plain words. */
function reason(status: number, answer: string): string {
  if (/SERR_157/.test(answer) || status === 401 || status === 403) return "Zoho refused the key. Copy it again from the Mail Agent in ZeptoMail.";
  if (/SM_111/.test(answer)) return "Zoho has not verified the domain of the sender address yet.";
  if (/SERR_156/.test(answer)) return "Zoho does not accept this server's address. Add it to the allowed IPs in ZeptoMail.";
  if (/LE_102/.test(answer)) return "The ZeptoMail account has no credit left.";
  if (/SM_128|AE_101/.test(answer)) return "Zoho has not approved the ZeptoMail account, or has blocked it.";
  return `Zoho did not take the email (${status}).`;
}

/** Zoho has no way to test a key alone: an empty request sends nothing, and shows if the address answers and the key is refused. */
export async function checkMail(s: MailSettings): Promise<void> {
  const r = await call(s, {}).catch((err) => {
    throw err instanceof MailError && err.maybeSent ? new MailError("The address could not be reached.") : err;
  });
  if (r.status === 404 || !/"(error|error_code|message)"/.test(r.answer)) throw new MailError("Nothing from Zoho was found at this address.");
  if (/SERR_157/.test(r.answer) || r.status === 401 || r.status === 403) throw new MailError(reason(r.status, r.answer));
}

export async function sendMail(mail: Mail): Promise<void> {
  const s = mailSettings();
  if (!s) throw new MailError("Email is not connected yet (Settings, Connections).");
  const r = await call(s, {
    from: { address: s.from, name: "Core9" },
    to: mail.to.map((address) => ({ email_address: { address } })),
    subject: mail.subject,
    htmlbody: mail.html,
    ...(mail.file && { attachments: [{ name: mail.file.name, mime_type: XLSX, content: mail.file.content.toString("base64") }] }),
  });
  if (r.ok) return;
  logger.warn({ status: r.status, code: /"(?:sub_)?code"\s*:\s*"([A-Z]+_\d+)"/.exec(r.answer)?.[1] }, "mail.refused");
  throw new MailError(reason(r.status, r.answer));
}
