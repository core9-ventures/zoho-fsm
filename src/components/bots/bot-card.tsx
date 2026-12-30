"use client";

import { Bot, ChevronDown, Copy } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { BotSteps } from "./bot-steps";
import { Button } from "@/components/ui/button";
import { runBotAction } from "@/modules/bots/bots.actions";
import { explained } from "@/lib/explain";
import { BOT_STEPS } from "@/modules/bots/bots.steps";
import { BOT_NAMES, type BotKey, type BotTask } from "@/modules/bots/bots.types";

type Task = BotTask & { total: number };
/** The first tasks are shown; the rest open with one click, so the bot never pushes the page away. */
const SHOWN = 3;
/** A press on more rows than this is asked once more. */
const ASK_FROM = 5;

/** What the bot found on this screen, with a button for each piece of work. Nothing changes before a press. */
export function BotCard({ bot, line, waiting, tasks }: { bot: BotKey; line: string; waiting?: boolean; tasks: Task[] }) {
  const router = useRouter();
  const [busy, start] = useTransition();
  const [open, setOpen] = useState("");
  const [sure, setSure] = useState("");
  const [more, setMore] = useState(false);

  const run = (task: string, act: string, ids: string[]) => {
    setSure("");
    start(async () => {
      const res = await runBotAction({ bot, task, act, ids });
      if (!res.ok) toast.error(res.error);
      else toast.success(res.data);
      router.refresh();
    });
  };
  const copy = (text: string) =>
    navigator.clipboard.writeText(text).then(
      () => toast.success("Message copied"),
      () => toast.error("The message could not be copied."),
    );

  return (
    <section aria-label={BOT_NAMES[bot]} className="bg-card rounded-lg border">
      <div className={`flex items-center gap-3 p-3 ${tasks.length ? "border-b" : ""}`}>
        <span className="bg-primary/10 text-primary rounded-md p-2">
          <Bot className="size-5" aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="text-sm font-semibold">{BOT_NAMES[bot]}</h2>
          <p className="text-muted-foreground text-xs">
            {line}
            {!tasks.length && !waiting && " Nothing to do now."}
          </p>
        </div>
      </div>
      {!!tasks.length && (
        <ul className="divide-y">
          {(more ? tasks : tasks.slice(0, SHOWN)).map((t) => {
            const all = t.acts?.find((a) => a.all);
            const each = t.acts?.filter((a) => a.one) ?? [];
            const ids = t.rows.map((r) => r.id);
            const cut = t.total > t.rows.length;
            const known = BOT_STEPS[bot][t.key];
            const todo = known?.button && !t.acts ? "You can look at the list. Someone with the right to do this has to press the button." : known?.do;
            const steps = known && todo ? ([todo, known.next] as const) : undefined;
            return (
              <li key={t.key} className="space-y-2 p-3">
                <div className="flex flex-wrap items-center gap-2">
                  <div className="min-w-56 flex-1" {...explained(t.hint, steps, t.title)}>
                    <p className="text-sm font-medium">{t.title}</p>
                    <p className="text-muted-foreground text-xs">{t.hint}</p>
                  </div>
                  <Button size="sm" variant="ghost" aria-expanded={open === t.key} onClick={() => setOpen(open === t.key ? "" : t.key)}>
                    {open === t.key ? "Hide" : "Show list"}
                  </Button>
                  {t.link && (
                    <Button size="sm" variant="ghost" asChild>
                      <Link href={t.link.href}>{t.link.label}</Link>
                    </Button>
                  )}
                  {all &&
                    (sure === t.key ? (
                      <span className="flex gap-1">
                        <Button size="sm" disabled={busy} onClick={() => run(t.key, all.key, ids)}>
                          Yes, {cut ? `the first ${ids.length}` : `all ${ids.length}`}
                        </Button>
                        <Button size="sm" variant="outline" onClick={() => setSure("")}>
                          No
                        </Button>
                      </span>
                    ) : (
                      <Button size="sm" disabled={busy} onClick={() => (ids.length > ASK_FROM ? setSure(t.key) : run(t.key, all.key, ids))}>
                        {all.all}
                      </Button>
                    ))}
                </div>
                {open === t.key && steps && <BotSteps steps={steps} />}
                {open === t.key && (
                  <div className="max-h-72 overflow-auto rounded-md border">
                    <table className="w-full text-sm">
                      <tbody>
                        {t.rows.map((r) => (
                          <tr key={r.id} className="hover:bg-accent/40 border-b last:border-0" {...explained(t.hint, steps, r.cells[0])}>
                            {r.cells.map((c, i) => (
                              <td key={i} className={i === 0 ? "px-3 py-1.5 font-medium whitespace-nowrap" : "text-muted-foreground px-3 py-1.5"}>
                                {i === 0 && r.href ? (
                                  <Link href={r.href} className="text-primary hover:underline">
                                    {c}
                                  </Link>
                                ) : (
                                  c
                                )}
                              </td>
                            ))}
                            {(r.copy || !!each.length) && (
                              <td className="px-3 py-1.5">
                                <span className="flex justify-end gap-1">
                                  {r.copy && (
                                    <Button size="sm" variant="ghost" onClick={() => copy(r.copy!)}>
                                      <Copy className="size-4" aria-hidden /> Copy message
                                    </Button>
                                  )}
                                  {each.map((a) => (
                                    <Button key={a.key} size="sm" variant="outline" disabled={busy} onClick={() => run(t.key, a.key, [r.id])}>
                                      {a.one}
                                    </Button>
                                  ))}
                                </span>
                              </td>
                            )}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    {cut && (
                      <p className="text-muted-foreground border-t px-3 py-2 text-xs">
                        The first {t.rows.length} of {t.total.toLocaleString("en-US")}.
                      </p>
                    )}
                  </div>
                )}
              </li>
            );
          })}
          {tasks.length > SHOWN && (
            <li className="p-1">
              <Button size="sm" variant="ghost" className="w-full" aria-expanded={more} onClick={() => setMore(!more)}>
                {more ? "Show less" : `${tasks.length - SHOWN} more`}
                <ChevronDown className={`size-4 ${more ? "rotate-180" : ""}`} aria-hidden />
              </Button>
            </li>
          )}
        </ul>
      )}
    </section>
  );
}
