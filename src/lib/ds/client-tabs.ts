/** The open client tabs: customer ids in order, and the page each one was left on. */
export type ClientTabsState = { open: string[]; at: Record<string, string> };

/** The saved tabs, without clients this person no longer has, and always with the client on screen. */
export function readTabs(saved: string | null, clientIds: string[], current: string): ClientTabsState {
  let open: string[] = [];
  const at: Record<string, string> = {};
  try {
    const s = JSON.parse(saved ?? "null") as Partial<ClientTabsState> | null;
    if (Array.isArray(s?.open)) open = [...new Set(s.open)].filter((id) => clientIds.includes(id));
    // Only pages of this app.
    for (const id of open) if (typeof s?.at?.[id] === "string" && /^\/(?![/\\])/.test(s.at[id])) at[id] = s.at[id];
  } catch {
    /* not readable: start again */
  }
  return { open: open.includes(current) ? open : [...open, current], at };
}

/** The tabs without this one, and the tab to show in its place: the next one, or the one before the last. */
export function afterClose(tabs: ClientTabsState, id: string): { next: ClientTabsState; show: string } {
  const i = tabs.open.indexOf(id);
  const open = tabs.open.filter((x) => x !== id);
  const at = { ...tabs.at };
  delete at[id];
  return { next: { open, at }, show: open[Math.min(i, open.length - 1)] };
}
