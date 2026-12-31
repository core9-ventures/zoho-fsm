/**
 * The other systems this app reads from, and what each one needs. The keys of the fields are the names of the server
 * settings they replace. The first field is the address (a second one ends in _URL_2): a kept password is never sent to
 * another address.
 */
export type ConnectionField = {
  key: string;
  label: string;
  /** Never shown again after saving. */
  secret?: boolean;
  optional?: boolean;
  placeholder?: string;
  hint?: string;
};
export type ConnectionDef = {
  key: string;
  name: string;
  /** What works once it is connected. */
  use: string;
  note?: string;
  fields: ConnectionField[];
  /** Server settings that belong to the server's own login and must not mix with a saved one. */
  clears?: string[];
};

const adms = (key: string, name: string, clients: string, prefix: string): ConnectionDef => ({
  key,
  name,
  use: `Vehicles, devices, new installations and online status of ${clients}`,
  note: "Use a login that can only read: the app never writes to ADMS. Once saved, new installations come in by themselves.",
  fields: [
    { key: `${prefix}_SERVER`, label: "Server", placeholder: "server address, port" },
    { key: `${prefix}_DATABASE`, label: "Database" },
    { key: `${prefix}_USER`, label: "User name" },
    { key: `${prefix}_PASSWORD`, label: "Password", secret: true },
  ],
});

export const CONNECTIONS: ConnectionDef[] = [
  {
    key: "drivesense",
    name: "DriveSense",
    use: "Nestlé ND plants, trips, alerts and device recovery",
    fields: [
      { key: "DRIVESENSE_API_URL", label: "API address", placeholder: "https://…/api/", hint: "The address of the DriveSense API, not of its web page." },
      { key: "DRIVESENSE_USERNAME", label: "User name" },
      { key: "DRIVESENSE_PASSWORD", label: "Password", secret: true },
    ],
  },
  {
    key: "hetu",
    name: "Hetu API",
    use: "Alerts of all clients, asked first, and live pictures for the camera bot",
    note: "Use an account of its own. A new sign-in may end the one DriveSense uses.",
    fields: [
      { key: "HETU_API_URL", label: "API address", placeholder: "https://api.hetuv2x.com" },
      { key: "HETU_APP_CID", label: "App ID (appCid)" },
      { key: "HETU_APP_SECRET", label: "App secret (appSecret)", secret: true },
    ],
    clears: ["HETU_LOGIN_PATH"],
  },
  adms("adms-ul", "ADMS Unilever", "Unilever, Allied, KKC and Haq", "HETU_SQL"),
  adms("adms-mg", "ADMS Magnum", "Magnum", "HETU_SQL_MAGNUM"),
  adms("adms-ne", "ADMS Nestlé Dedicated", "Nestlé Dedicated", "HETU_SQL_NESTLE"),
  {
    key: "ai",
    name: "AI model",
    use: "The assistant and reading of photos",
    fields: [
      { key: "LLM_BASE_URL", label: "API address", placeholder: "https://…/v1", hint: "Any service that works like the OpenAI API." },
      { key: "LLM_BASE_URL_2", label: "Second address", optional: true, placeholder: "https://…/v1", hint: "Another way to the same service, used when the first does not answer. For example: internet first, office network second." },
      { key: "LLM_MODEL", label: "Model name" },
      { key: "LLM_API_KEY", label: "API key", secret: true, optional: true },
    ],
    clears: ["LLM_MODEL_QUICK", "LLM_AZURE"],
  },
  {
    key: "files",
    name: "Alert pictures",
    use: "Backup for the camera bot when a camera gives no live picture",
    note: "The server that holds the pictures of the alerts. The test opens one real picture.",
    fields: [{ key: "HETU_FILES_URL", label: "Address", placeholder: "https://…/", hint: "The part of a picture's address that comes before ftp/." }],
  },
  {
    key: "mail",
    name: "Email (Zoho)",
    use: "Reports sent by email",
    note: "From Zoho ZeptoMail: open your Mail Agent, then its API settings. The test sends no email.",
    fields: [
      { key: "MAIL_API_URL", label: "API address", placeholder: "https://…/v1.1/email", hint: "As shown next to the key in ZeptoMail." },
      { key: "MAIL_API_KEY", label: "API key", secret: true },
      { key: "MAIL_FROM", label: "Send from", placeholder: "reports@yourcompany.com", hint: "Its domain must be verified in ZeptoMail." },
    ],
  },
  {
    key: "jobtracker",
    name: "Job Tracker",
    use: "New visits from the Job Tracker, without uploading its file",
    fields: [
      { key: "JOBTRACKER_EXPORT_URL", label: "Download link of the Excel export", secret: true },
      { key: "JOBTRACKER_AUTH_HEADER", label: "Authorization header", secret: true, optional: true },
    ],
  },
];

export const connectionDef = (key: string) => CONNECTIONS.find((c) => c.key === key);

export type Values = Record<string, string>;

/** An address inside an office or on this computer: it never crosses the internet. */
export function isInternal(url: string): boolean {
  const host = URL.canParse(url) ? new URL(url).hostname : "";
  return host === "localhost" || /^(127|10|192\.168|172\.(1[6-9]|2\d|3[01]))\.[\d.]+$/.test(host) || /\.(local|internal|lan)$/.test(host);
}

/**
 * What will be saved: the typed values, with a secret that was left empty taken from the saved ones, but only while the
 * address stays the same. `missing` names the fields that still need a value.
 */
export function mergeValues(def: ConnectionDef, typed: Values, saved: Values | null): { values: Values; missing: Record<string, string> } {
  const clean = (key: string) => (typed[key] ?? "").trim();
  const [address] = def.fields;
  const url = clean(address.key) || (address.secret ? (saved?.[address.key] ?? "") : "");
  const second = def.fields.find((f) => f.key.endsWith("_URL_2"));
  const url2 = second ? clean(second.key) : "";
  const known = [saved?.[address.key], second && saved?.[second.key]].filter(Boolean);
  const same = !!saved && (second ? known.includes(url) && (!url2 || known.includes(url2)) : url === saved[address.key]);
  const values: Values = { [address.key]: url };
  const missing: Record<string, string> = {};
  for (const f of def.fields) {
    if (f !== address) values[f.key] = clean(f.key) || (f.secret && same ? (saved?.[f.key] ?? "") : "");
    if (!values[f.key] && !f.optional) missing[f.key] = f.secret && saved && !same ? "The address is new, so enter this again." : "Fill this in.";
  }
  if (url && address.key.endsWith("_URL") && !/^https?:\/\/[^\s/]+/i.test(url)) missing[address.key] = "Start with https://";
  if (second && url2 && !/^https?:\/\/[^\s/]+/i.test(url2)) missing[second.key] = "Start with https://";
  // Without https the key and the pictures can be read on the way.
  if (def.key === "ai")
    for (const [key, u] of [[address.key, url], [second!.key, url2]])
      if (/^http:/i.test(u) && !isInternal(u)) missing[key] = "An address on the internet must start with https://";
  return { values, missing };
}

/** One card on the page. Never holds a secret. */
export type ConnectionCard = {
  key: string;
  /** saved: typed in here. server: from the server's own settings. locked: saved, but it can no longer be opened. */
  state: "saved" | "server" | "off" | "locked";
  /** The values that are not secret. */
  shown: Values;
  changedBy: string | null;
  changedAt: string | null;
  test: { ok: boolean; note: string; at: string } | null;
};
