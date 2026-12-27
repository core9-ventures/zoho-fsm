export type Tone = "" | "g" | "a" | "r";
/** `href` is left out when this person cannot open the list behind the number. */
/** `todo`: this number is work for Core9, and what to do with it. `ask`: the same for the client's own people. Both show on Home. */
/** Who does the work: a technician on a visit, a call to the transporter, or the office itself. */
export type Who = "visit" | "call" | "office";
/** `who`: the group of a `todo` on Home (the office when left out). `shared`: counted over all clients, not the picked one. */
export type Counter = { label: string; value: number | string; hint: string; href?: string; tone?: Tone; todo?: string; ask?: string; who?: Who; shared?: boolean };
export type Part = { label: string; value: number; tone: Tone; href?: string };
export type Chart =
  /** One bar per name, longest first. */
  | { kind: "bars"; title: string; rows: { label: string; value: number; href?: string }[] }
  /** One column per day or month, oldest first. */
  | { kind: "columns"; title: string; rows: { label: string; value: number }[] }
  /** How a whole is divided by state. */
  | { kind: "share"; title: string; parts: Part[] };
export type List = { title: string; empty: string; rows: { href?: string; title: string; note: string }[]; more?: string };
/** `whole`: these numbers cover every client, not only the one picked at the top. */
export type Dash = { counters: Counter[]; charts: Chart[]; list?: List; note?: string; whole?: boolean | string };
