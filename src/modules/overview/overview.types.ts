export type Tone = "" | "g" | "a" | "r";
/** `href` is left out when this person cannot open the list behind the number. */
export type Counter = { label: string; value: number | string; hint: string; href?: string; tone?: Tone };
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
