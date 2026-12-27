import "server-only";
import { dashOf, type OverviewContext } from "./overview.service";
import type { Counter, Tone } from "./overview.types";
import { logger } from "@/lib/logger";
import type { MenuModule } from "@/lib/modules";

/** One line on Home: how many, what they are, what to do with them, and the list behind it. */
export type Todo = { label: string; value: number | string; action: string; hint: string; href: string; tone: Tone; /** What it covers when that is not the client picked at the top. */ covers?: string };

/** The sub-modules without work to hand out: their numbers are for reading only. */
const NO_WORK = new Set(["nd/chat", "nd/sites", "billing/reports", "settings/activity", "devices/register"]);

export const workPages = (m: MenuModule) => m.pages.filter((p) => p.key && !NO_WORK.has(p.key));

const byNeed = (a: Todo, b: Todo) => Number(b.tone === "r") - Number(a.tone === "r") || Number(b.value) - Number(a.value) || 0;

/** The counters that are work for this person, red first, then the most. The numbers are the ones on the screens themselves. */
export function todosFrom(counters: Counter[], customer: boolean): Todo[] {
  return counters
    .flatMap((c) => {
      const action = customer ? c.ask : c.todo;
      return action && c.href && c.value !== 0 ? [{ label: c.label, value: c.value, action, hint: c.hint, href: c.href, tone: c.tone ?? "" }] : [];
    })
    .sort(byNeed);
}

/** What waits in one module. A sub-module that cannot be read is named, so an empty list never hides a failure. */
export async function todoOf(m: MenuModule, context: OverviewContext, customer: boolean) {
  const pages = workPages(m);
  const read = await Promise.allSettled(pages.map((p) => dashOf(p.key!, context)));
  const failed: string[] = [];
  const items = read.flatMap((r, i) => {
    if (r.status === "fulfilled") {
      // A source that did not answer leaves its counters out and says so in the note.
      if (r.value.note?.includes("could not be read")) failed.push(pages[i].label);
      const { whole } = r.value;
      const covers = typeof whole === "string" ? whole : whole ? "All clients" : undefined;
      return todosFrom(r.value.counters, customer).map((t) => ({ ...t, covers }));
    }
    logger.error({ err: r.reason, page: pages[i].key }, "home.todo_failed");
    failed.push(pages[i].label);
    return [];
  });
  return { items: items.sort(byNeed), failed };
}
