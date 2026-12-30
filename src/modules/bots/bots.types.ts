/**
 * What a bot shows on its screen. It prepares the work; nothing changes before a person presses a button, and the
 * button works only on what still needs it at that moment.
 */
export type BotRow = {
  id: string;
  cells: string[];
  href?: string;
  /** A message ready to send. The bot never sends it: a person copies it. */
  copy?: string;
};

/** A button: `one` on each row, `all` for the whole list. */
export type BotAct = { key: string; one?: string; all?: string };

export type BotTask = {
  key: string;
  title: string;
  hint: string;
  rows: BotRow[];
  acts?: BotAct[];
  link?: { label: string; href: string };
};

/** `line`: how things stand, in one sentence. */
/** `waiting`: the bot cannot judge yet, and the line says what it needs. */
export type BotView = { line: string; tasks: BotTask[]; waiting?: boolean };

export const BOT_NAMES = {
  health: "Vehicle health bot",
  safety: "Safety bot",
  dispatch: "Dispatch bot",
  requests: "Requests bot",
  installations: "Installations bot",
  service: "Service bot",
  visits: "Visits bot",
  fleet: "Fleet bot",
  billing: "Billing bot",
  invoices: "Invoices bot",
  nd: "Device recovery bot",
} as const;
export type BotKey = keyof typeof BOT_NAMES;
export const BOT_KEYS = Object.keys(BOT_NAMES) as [BotKey, ...BotKey[]];

/** Rows of one task on the screen, and the most one press works on. */
export const BOT_ROWS = 50;

export const count = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;
