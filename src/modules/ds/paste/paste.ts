/**
 * "Paste a field message" (legacy paste.js:5-66 WA / waKinds / waType / waParse), ported verbatim.
 * A technician's WhatsApp post (one or several, with or without "date, time - name:" headers) becomes one job per
 * vehicle, which then opens the normal record form pre-filled — photos, signatures and device moves still go through
 * the form, so nothing skips the usual checks. Pure: `today` is passed in.
 */
export const WA = {
  HDR: /^(\d{1,2})\/(\d{1,2})\/(\d{2,4}),?\s+(\d{1,2}):(\d{2})\s*([AP]M)?\s*-\s*([^:]+):\s?(.*)$/i,
  MEDIA: /(?:IMG|VID|PTT|AUD|DOC|STK)-\d{8}-WA\d+\.\w+(?:\s*\(file attached\))?|<Media omitted>/gi,
  PLATE: /(?<![A-Z0-9])([A-Z]{1,4})\s*[-_ ]?\s*(\d{2,4})(?![0-9])/gi,
  SKIP: new Set([
    "IMG",
    "VID",
    "PTT",
    "AUD",
    "DOC",
    "STK",
    "WA",
    "IP",
    "CH",
    "Q",
    "PC",
    "HO",
    "DS",
    "ID",
    "SD",
    "GB",
    "PM",
    "AM",
    "NO",
    "ROI",
    "SIM",
    "KHI",
    "LHR",
  ]),
  LOC: [
    [/karachi|\bkdc\b|\bkhi\b/i, "Karachi"],
    [/rahim yar|\bryk\b/i, "Rahim Yar Khan"],
    [/faisalabad|\bfsd\b|sahiyan/i, "Faisalabad"],
    [/multan/i, "Multan"],
    [/\bisb\b|islamabad/i, "Islamabad"],
    [/hyderabad|\bhyd\b/i, "Hyderabad"],
    [/sheikhupura|\bskp\b|fecto/i, "Sheikhupura"],
    [/manga|lahore|gulberg|thokar|sundar|sunder|\blhr\b|phool ?nagar/i, "Lahore"],
  ] as [RegExp, string][],
};

const norm = (s: string) =>
  String(s || "")
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "");

export function waKinds(t: string) {
  const s = t.toLowerCase();
  const k = new Set<string>();
  const swap =
    /old device|device dead|dead device|(device|divece|dvr)\s*(replac|chang)|replac\w*\s*(the\s*)?(device|divece|dvr)|new device/.test(
      s,
    );
  if (/new\s*instal|new\s*insatll/.test(s)) k.add(swap ? "Device Replacement" : "New Installation");
  if (/\bre[\s-]*install|reinstal/.test(s)) k.add("Reinstallation");
  if (swap) k.add("Device Replacement");
  if (
    /device\s*remov|remov\w*\s*(the\s*)?device|uninstall|removal|dismantl/.test(s) &&
    !/hdd|ssd|sd card|from portal/.test(s) &&
    !k.has("Device Replacement")
  )
    k.add("Device Removal");
  if (/\bredo\b|re-do/.test(s)) k.add("Redo");
  if (/\bservic(e|ed|ing)\b/.test(s) && !k.has("Redo")) k.add("Service");
  if (
    /sim\s*chang|dsm|adas|alert|record|gps|camera|fix|align|remount|issue|resolv|repair|servic|antenna|wir|harness|offline|online/.test(
      s,
    )
  )
    k.add("Work");
  return k;
}

export function waType(k: Set<string>) {
  for (const t of ["New Installation", "Reinstallation", "Device Replacement", "Device Removal"])
    if (k.has(t)) return t;
  if (k.has("Redo")) return "Redo Service";
  if (k.has("Service")) return "Service";
  return k.has("Work") ? "Redo Service" : "";
}

export type PasteVehicle = { id: string; plate: string; city?: string | null };
export type PasteJob = {
  key: string;
  vid: string;
  plate: string;
  texts: string[];
  media: string[];
  who: string[];
  date: string;
  time: string;
  text: string;
  type: string;
  replace: boolean;
  serials: string[];
  sim: string;
  other: boolean;
  location: string;
  before: boolean;
  after: boolean;
  tamper: boolean;
  photos: number;
  videos: number;
};

const addDaysIso = (d: string, n: number) =>
  new Date(Date.parse(`${d}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);

export function waParse(raw: string, vehicles: PasteVehicle[], today: string): PasteJob[] {
  const idx: Record<string, string> = {};
  const byId: Record<string, PasteVehicle> = {};
  for (const v of vehicles) {
    byId[v.id] = v;
    if (v.plate && v.plate !== "NONE") idx[norm(v.plate)] = v.id;
  }
  // 1. split into messages
  type Msg = { date: string; time: string; who: string; lines: string[]; media?: string[]; text?: string };
  const msgs: Msg[] = [];
  for (const line of String(raw || "")
    .replace(/‎| /g, " ")
    .split(/\r?\n/)) {
    const m = line.match(WA.HDR);
    if (m) {
      const [, mo, d, y0, h0, mi, ap, who, txt] = m;
      const y = +y0 < 100 ? 2000 + +y0 : +y0;
      const h = (+h0 % 12) + (ap && ap.toUpperCase() === "PM" ? 12 : 0);
      msgs.push({
        date: `${y}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`,
        time: `${String(h).padStart(2, "0")}:${mi}`,
        who: who.trim(),
        lines: [txt],
      });
    } else if (msgs.length && msgs.some((x) => x.who)) msgs[msgs.length - 1].lines.push(line);
    else if (line.trim()) msgs.push({ date: "", time: "", who: "", lines: [line] }); // no message headers: one line = one message
  }
  // 2. plates per message; follow-up captions without a plate belong to the sender's last vehicle
  const last: Record<string, string> = {};
  type Job = {
    key: string;
    vid: string;
    plate: string;
    texts: string[];
    media: string[];
    who: Set<string>;
    date: string;
    time: string;
  };
  const jobs: Record<string, Job> = {};
  for (const m of msgs) {
    const full = m.lines.join("\n");
    m.media = (full.match(WA.MEDIA) || [])
      .filter((x) => !/omitted/i.test(x))
      .map((x) => x.replace(/\s*\(file attached\)/i, ""));
    m.text = full
      .replace(WA.MEDIA, " ")
      .replace(/<This message was edited>|This message was deleted|You deleted this message/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    const found: string[] = [];
    const unknown: string[] = [];
    for (const [, a, b] of m.text.matchAll(WA.PLATE)) {
      if (WA.SKIP.has(a.toUpperCase())) continue;
      const k = norm(a + b);
      if (idx[k]) {
        if (!found.includes(idx[k])) found.push(idx[k]);
      } else if (a.length >= 2 && b.length >= 3 && !unknown.includes(`${a.toUpperCase()}-${b}`))
        unknown.push(`${a.toUpperCase()}-${b}`);
    }
    let keys = found.map((id) => `v:${id}`);
    if (!keys.length && unknown.length) keys = unknown.slice(0, 1).map((p) => `n:${p}`);
    if (!keys.length && last[m.who] !== undefined) keys = [last[m.who]];
    if (!keys.length && !m.text && !m.media.length) continue;
    if (!keys.length) keys = ["?"];
    if (keys.length === 1) last[m.who] = keys[0];
    for (const k of keys) {
      const j = (jobs[k] ??= {
        key: k,
        vid: k.startsWith("v:") ? k.slice(2) : "",
        plate: k.startsWith("n:") ? k.slice(2) : k.startsWith("v:") ? byId[k.slice(2)].plate : "",
        texts: [],
        media: [],
        who: new Set(),
        date: "",
        time: "",
      });
      if (m.text) j.texts.push(m.text);
      j.media.push(...m.media);
      if (m.who) j.who.add(m.who.replace(/\s+C9.*$/i, "").trim() || m.who);
      if (m.date && !j.date) {
        j.date = m.date;
        j.time = m.time;
      }
    }
  }
  // 3. what each job is
  return Object.values(jobs)
    .filter((j) => j.key !== "?")
    .map((j) => {
      const t = j.texts.join(" | ");
      const k = waKinds(t);
      const serials = [...t.matchAll(/(?<!\d)(67\d{6,10})(?!\d)/g)].map((x) => x[1]);
      const sim =
        (t.match(/sim(?:\s*(?:no|number|#))?\s*[:.-]?\s*(\d{5,13})/i) || t.match(/(03\d{2}[- ]?\d{7})/) || [])[1] || "";
      const dm = t.match(/\b(\d{1,2})[\/.-](\d{1,2})[\/.-](20\d\d)\b/);
      const dd = t.match(/\b(\d{1,2})[\/.](\d{1,2})\b(?![\/.]\d)/);
      const dy = /yesterday/i.test(t) ? addDaysIso(today, -1) : today;
      const date =
        j.date ||
        (dm
          ? `${dm[3]}-${dm[2].padStart(2, "0")}-${dm[1].padStart(2, "0")}`
          : dd && +dd[2] <= 12 && +dd[1] <= 31
            ? `${dy.slice(0, 4)}-${dd[2].padStart(2, "0")}-${dd[1].padStart(2, "0")}`
            : dy);
      const before = /\bbefore\b|\bbefor\b/i.test(t);
      const after = /\bafter\b|\bdone\b|complete|resolved|\bok\b|online|added/i.test(t);
      const v = j.vid ? byId[j.vid] : null;
      const by = t.match(/\bby\s+([A-Za-z]+(?:\s+[A-Z][a-z]+)?)/);
      if (!j.who.size && by) j.who.add(by[1].replace(/^./, (c) => c.toUpperCase()));
      return {
        ...j,
        who: [...j.who],
        text: t,
        type: waType(k),
        replace: k.has("Device Replacement"),
        serials: [...new Set(serials)],
        sim,
        date,
        time: j.time,
        other:
          /nestl|n[ae]stle|\bpqf\b|\bskp\b|\bwdc\b|allied|\bdhl\b|head office|emirates logistics/i.test(t) &&
          !/unil|uniliver|uni liver|upfl/i.test(t),
        location: (WA.LOC.find(([re]) => re.test(t)) || [])[1] || v?.city || "",
        before,
        after,
        tamper: /tamper|temper/i.test(t),
        photos: j.media.filter((x) => /^IMG/i.test(x)).length,
        videos: j.media.filter((x) => /^VID/i.test(x)).length,
      };
    });
}
