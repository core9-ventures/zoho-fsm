/** The page with every client, shown when no tab is open. */
export const CLIENTS_PAGE = "/ds/clients";
/** Asks the tabs to open a client; the detail is its id. */
export const OPEN_CLIENT = "core9:open-client";

/** The open client tabs: customer ids in order, and the page each one was left on. */
export type ClientTabsState = { open: string[]; at: Record<string, string> };

/** With an ND tab, ND pages belong to it and to no client. */
const ofTab = (id: string, page: string, ids: string[]) => !ids.includes("nd") || page.startsWith("/nd/") === (id === "nd");

/** The saved tabs, without clients this person no longer has, and always with the client on screen (null: none is). */
export function readTabs(saved: string | null, clientIds: string[], current: string | null): ClientTabsState {
  let open: string[] = [];
  const at: Record<string, string> = {};
  try {
    const s = JSON.parse(saved ?? "null") as Partial<ClientTabsState> | null;
    if (Array.isArray(s?.open)) open = [...new Set(s.open)].filter((id) => clientIds.includes(id));
    // Only pages of this app.
    for (const id of open) if (typeof s?.at?.[id] === "string" && /^\/(?![/\\])/.test(s.at[id]) && ofTab(id, s.at[id], clientIds)) at[id] = s.at[id];
  } catch {
    /* not readable: start again */
  }
  return { open: current === null || open.includes(current) ? open : [...open, current], at };
}

/** The tabs without this one, and the tab to show in its place: the next one, or the one before the last; null when none is left. */
export function afterClose(tabs: ClientTabsState, id: string): { next: ClientTabsState; show: string | null } {
  const i = tabs.open.indexOf(id);
  const open = tabs.open.filter((x) => x !== id);
  const at = { ...tabs.at };
  delete at[id];
  return { next: { open, at }, show: open[Math.min(i, open.length - 1)] ?? null };
}

/** The tabs with a closed one back in its place, on the page it was left on. */
export function reopen(tabs: ClientTabsState, id: string, i: number, page: string | undefined): ClientTabsState {
  if (tabs.open.includes(id)) return tabs;
  return { open: [...tabs.open.slice(0, i), id, ...tabs.open.slice(i)], at: page ? { ...tabs.at, [id]: page } : tabs.at };
}
