/** Finds the words on buttons and fields on the page, for ExplainLayer and the Guide. Browser only. */
import { wordMeaning, type WordKind } from "./glossary";
import { SCREENS } from "./guides";

/** What it is, and where known: what can be done about it, and what comes next. */
export type Meaning = { title: string; text: string; todo?: string; next?: string };

const BUTTON = "button,a,summary,[role=button],[role=tab]";
const FIELD = "label,th,dt,legend";
/** A number tile that is no link, or the title of a section. */
const TILE = ".ds-kpi,[data-tile],h2,h3,[data-slot=card-title]";
const CONTROL = "input,select,textarea,[role=combobox]";

/** The first words on an element: a field name without its input, options or star. */
export function wordsOn(el: Element): string {
  const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  for (let n = walk.nextNode(); n; n = walk.nextNode()) {
    const text = n.textContent?.trim();
    if (text && /[\p{L}]/u.test(text) && !n.parentElement?.closest("option,textarea,.sr-only")) return text;
  }
  return el.getAttribute("aria-label") ?? "";
}

const look = (kind: WordKind, el: Element, pathname: string): Meaning | null => {
  // A button often builds its words from parts ("Core9 " + "Assistant"), so its whole text is tried first.
  const all = kind !== "fields" ? [(el.textContent ?? "").replace(/\s+/g, " ").trim(), wordsOn(el), el.getAttribute("aria-label") ?? ""] : [wordsOn(el)];
  for (const title of all) {
    const text = title && wordMeaning(kind, title, pathname);
    if (text) return { title: title.replace(/\s*\*$/, ""), text };
  }
  return null;
};

/** The page of one record: what a person finds there. */
const RECORDS: [RegExp, string][] = [
  [/^\/ds\/fleet\/(?!new$|move$)[^/]+$/, "Opens this vehicle: its device, service plan, history and pictures."],
  [/^\/ds\/devices\/(?!new$)[^/]+$/, "Opens this device: where it is, and where it has been."],
  [/^\/ds\/records\/(?!new$|paste$|verify$)[^/]+$/, "Opens this visit: its checks, pictures and signatures."],
  [/^\/work-orders\/[^/]+$/, "Opens this job: its plan, pictures and signature."],
  [/^\/installations\/(?!drivesense$|photo-changes$)[^/]+$/, "Opens this record: the device, the checklist and the pictures."],
  [/^\/customers\/[^/]+$/, "Opens this customer: places, equipment and work."],
  [/^\/assets\/[^/]+$/, "Opens this item: its warranty and its history."],
  [/^\/estimates\/[^/]+$/, "Opens this price offer."],
  [/^\/invoices\/[^/]+$/, "Opens this invoice, with its payments."],
  [/^\/nd\/entries\/[^/]+$/, "Opens this inspection: every check and its result."],
  [/^\/my-jobs\/[^/]+$/, "Opens this job: the address, what to do and what to bring."],
];

/** Where a link without words of its own in the glossary goes. */
function linkMeaning(a: Element, pathname: string): Meaning | null {
  if (!(a instanceof HTMLAnchorElement) || a.origin !== location.origin) return null;
  const title = wordsOn(a);
  if (!title || title.length > 60) return null;
  const say = (text: string) => ({ title, text });
  if (a.closest("th")) return say("Press it to sort the list by this. Press again to turn the order around.");
  const record = RECORDS.find(([on]) => on.test(a.pathname));
  if (record) return a.pathname === pathname ? null : say(record[1]);
  if (!a.search) return Object.hasOwn(SCREENS, a.pathname) ? say(SCREENS[a.pathname]) : null;
  return new URLSearchParams(a.search).has("page") ? null : say("Shows only these in the list.");
}

/** What a button, tab, link or tile does. A tile that opens its list says so. */
function buttonMeaning(el: Element, pathname: string): Meaning | null {
  // The main menu shows its pages in a card of its own.
  if (el.closest("nav[aria-label=Modules]")) return null;
  const sort = el.closest("th") && look("fields", el, pathname);
  if (sort) return { ...sort, todo: "Press it to sort the list by this." };
  const does = look("buttons", el, pathname);
  if (does) return does;
  const tile = look("tiles", el, pathname);
  if (!tile) return linkMeaning(el, pathname);
  const number = el.matches("a") && /\d/.test((el.textContent ?? "").replace(tile.title, ""));
  return number ? { ...tile, todo: "Press it to see the list behind this number." } : tile;
}

/** What the element under the pointer is, or null when there is nothing to explain. */
export function meaningAt(target: Element, pathname: string): { el: HTMLElement; meaning: Meaning; label: boolean } | null {
  const own = target.closest<HTMLElement>("[data-explain]");
  const button = target.closest<HTMLElement>(BUTTON);
  if (own) {
    const d = own.dataset;
    const meaning = { title: d.explainTitle ?? own.textContent?.trim() ?? "", text: d.explain ?? "", todo: d.explainDo, next: d.explainNext };
    // A button in an explained row says what it does itself, and what follows is the same.
    const does = button && own !== button && own.contains(button) && !button.title ? buttonMeaning(button, pathname) : null;
    // A whole row waits a little like a button, so moving over a list stays calm.
    return does ? { el: button!, meaning: { ...does, next: d.explainNext }, label: false } : { el: own, meaning, label: !d.explainTitle };
  }
  if (button && !button.matches("[role=combobox]")) {
    // The browser already shows a title of its own.
    const meaning = button.title ? null : buttonMeaning(button, pathname);
    return meaning && { el: button, meaning, label: false };
  }
  const control = target.closest<HTMLElement>(CONTROL);
  if (control) {
    const label = (control as HTMLInputElement).labels?.[0];
    const title = label ? wordsOn(label) : (control.getAttribute("aria-label") ?? "");
    const text = wordMeaning("fields", title, pathname);
    return text ? { el: control, meaning: { title: title.replace(/\s*\*$/, ""), text }, label: false } : null;
  }
  const field = target.closest<HTMLElement>(FIELD);
  const meaning = field && look("fields", field, pathname);
  if (meaning) return { el: field, meaning, label: true };
  const tile = target.closest<HTMLElement>(TILE);
  const means = tile && look("tiles", tile, pathname);
  return means ? { el: tile, meaning: means, label: true } : null;
}

const visible = (el: Element) => {
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0;
};

export type Explained = Meaning & { el: HTMLElement; kind: WordKind };

/** Every button, tile and field on the open screen that has an explanation, once each, in reading order. */
export function explainedOn(root: ParentNode, pathname: string): Explained[] {
  const seen = new Set<string>();
  const out: Explained[] = [];
  for (const el of root.querySelectorAll<HTMLElement>(`${BUTTON},${FIELD},${TILE}`)) {
    if (el.closest("tbody") && !el.matches("button")) continue;
    const field = el.matches(FIELD);
    const words = field || el.matches(TILE) ? null : look("buttons", el, pathname);
    const kind: WordKind = field ? "fields" : words ? "buttons" : "tiles";
    const meaning = words ?? look(kind, el, pathname);
    const key = `${kind}|${meaning?.text}`;
    if (!meaning || seen.has(key) || !visible(el)) continue;
    seen.add(key);
    out.push({ ...meaning, el, kind });
  }
  return out;
}

/** The thing a guide step points at. */
export function findTarget(find: { text?: string; css?: string }): HTMLElement | null {
  if (find.css) return [...document.querySelectorAll<HTMLElement>(find.css)].find(visible) ?? null;
  const want = (find.text ?? "").toLowerCase();
  const all = [...document.querySelectorAll<HTMLElement>(`main :is(${BUTTON},${FIELD},h2,h3,[data-slot=card-title])`)].filter(visible);
  const words = (el: Element) => (el.textContent ?? "").replace(/\s+/g, " ").trim().toLowerCase();
  return all.find((el) => words(el) === want) ?? all.find((el) => words(el).startsWith(want)) ?? null;
}

const GAP = 10;
const EDGE = 8;

/** Puts a small box under `box`, or above it when there is no room, and never outside the screen. */
export function placeNear(el: HTMLElement, box: { left: number; top: number; bottom: number; width: number }) {
  const { width, height } = el.getBoundingClientRect();
  const left = Math.min(Math.max(EDGE, box.left + box.width / 2 - width / 2), window.innerWidth - width - EDGE);
  const below = box.bottom + GAP;
  const above = below + height > window.innerHeight - EDGE;
  const top = above ? box.top - GAP - height : below;
  el.dataset.side = above ? "above" : "below";
  el.style.left = `${Math.max(EDGE, left)}px`;
  el.style.top = `${Math.min(Math.max(EDGE, top), Math.max(EDGE, window.innerHeight - height - EDGE))}px`;
  el.style.visibility = "visible";
}
