"use client";

import { ArrowLeft, ArrowRight, Check, ChevronDown, CircleHelp, Search, X } from "lucide-react";
import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { toast } from "sonner";
import { EXPLAIN_OFF } from "@/components/explain-layer";
import { GlideTabs } from "@/components/glide-tabs";
import { KeepHeart } from "@/components/keep-heart";
import { LessonList, LessonPlayer } from "@/components/training";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { explainedOn, findTarget, type Explained } from "@/lib/explain-dom";
import { audienceOf, faqsFor, type Faq } from "@/lib/faqs";
import { aboutScreen, isOn, tasksFor, type Right, type Step, type Task } from "@/lib/guides";
import type { MenuModule } from "@/lib/modules";
import { trainingFor, type Lesson } from "@/lib/training";
import { CLIENT_SCREENS } from "@/lib/training-client";
import { cn } from "@/lib/utils";

/** The place next to the page where the column goes (AppShell). Without it the column floats at the side. */
export const HELP_SLOT = "help-column";
/** Kept for this browser tab, so the column and the open task survive a reload. */
const OPEN = "core9.help.open";
const RUNNING = "core9.help.step";
/** The training lesson that plays, and its page. */
const PLAYING = "core9.training.now";
/** Answers this person marked with the heart: they come first. */
const KEPT = "core9.help.kept";
const OFFER = "training-offer";
const OFFER_AFTER_MS = 4_000;
const TABS = [
  ["screen", "This screen"],
  ["how", "How to"],
  ["training", "Training"],
  ["faq", "Questions"],
] as const;
type Tab = (typeof TABS)[number][0];
type Run = { key: string; step: number };
type Box = { left: number; top: number; width: number; height: number };

const store = (kind: "localStorage" | "sessionStorage") => ({
  get: (k: string) => {
    try {
      return window[kind].getItem(k);
    } catch {
      return null;
    }
  },
  set: (k: string, v: string | null) => {
    try {
      if (v === null) window[kind].removeItem(k);
      else window[kind].setItem(k, v);
    } catch {
      /* storage unavailable: it still works until the page reloads */
    }
  },
});

/**
 * Help: a button in the top bar that opens a column next to the page. It says what the screen is for and what its buttons
 * and fields do, walks through tasks step by step (lib/guides.ts) and answers questions (lib/faqs.ts). The page stays
 * usable all the time. `hrefs`: the menu of this person, which decides the tasks and questions they get; `may` leaves out
 * what they have no right to do. `menu` decides their training (lib/training.ts), and `person` keeps apart what several
 * people on one computer have finished.
 */
export function Guide({ hrefs, may, menu, person }: { hrefs: readonly string[] | "tech"; may?: (right: Right) => boolean; menu: MenuModule[] | "tech"; person: string }) {
  const pathname = usePathname();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  /** Kept here, so leaving a task or a lesson returns to the list it came from. */
  const [tab, setTab] = useState<Tab>("screen");
  const [run, setRun] = useState<Run | null>(null);
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  const tasks = useMemo(() => tasksFor(hrefs, may), [hrefs, may]);
  const task = run ? tasks.find((t) => t.key === run.key) : undefined;
  const lessons = useMemo(() => trainingFor(menu), [menu]);
  const [playing, setPlaying] = useState<{ key: string; stop: number } | null>(null);
  const [done, setDone] = useState<string[]>([]);
  const lesson = playing ? lessons.find((l) => l.key === playing.key) : undefined;
  const doneKey = `core9.training.done.${person}`;

  useEffect(() => {
    setSlot(document.getElementById(HELP_SLOT) ?? document.body);
    setOpen(store("sessionStorage").get(OPEN) === "1");
    const [key, step] = (store("sessionStorage").get(RUNNING) ?? "").split("|");
    if (key) setRun({ key, step: Number(step) || 0 });
    const [playKey, stop] = (store("sessionStorage").get(PLAYING) ?? "").split("|");
    if (playKey) setPlaying({ key: playKey, stop: Number(stop) || 0 });
  }, []);
  useEffect(() => setDone((store("localStorage").get(doneKey) ?? "").split("|").filter(Boolean)), [doneKey]);
  const play = useCallback((next: { key: string; stop: number } | null) => {
    setPlaying(next);
    store("sessionStorage").set(PLAYING, next && `${next.key}|${next.stop}`);
    if (!next) return;
    toast.dismiss(OFFER);
    setTab("training");
    setOpen(true);
    store("sessionStorage").set(OPEN, "1");
  }, []);
  const finish = (key: string) => {
    const all = [...new Set([...done, key])];
    setDone(all);
    store("localStorage").set(doneKey, all.join("|"));
    const after = lessons[lessons.findIndex((l) => l.key === key) + 1];
    play(after ? { key: after.key, stop: 0 } : null);
    if (!after) toast.success("Training finished. You can watch any part again under Help.");
  };
  // Offered one time to each person, never again on this computer.
  const hasLessons = lessons.length > 0;
  useEffect(() => {
    const offered = `core9.training.offered.${person}`;
    if (!hasLessons || store("localStorage").get(offered)) return;
    const timer = window.setTimeout(() => {
      store("localStorage").set(offered, "1");
      // Somebody who already opened Help has found the training.
      if (document.documentElement.hasAttribute("data-help-open")) return;
      toast("Would you like a tour of the app?", {
        id: OFFER,
        description: "It shows the pages made for your work. You find it later under Help, Training.",
        position: "bottom-right",
        duration: 15_000,
        closeButton: true,
        action: { label: "Start", onClick: () => play({ key: lessonsNow.current[0].key, stop: 0 }) },
      });
    }, OFFER_AFTER_MS);
    return () => window.clearTimeout(timer);
  }, [hasLessons, person, play]);
  const lessonsNow = useRef(lessons);
  lessonsNow.current = lessons;
  // The left menu makes room on a smaller computer screen (globals.css).
  useEffect(() => {
    document.documentElement.toggleAttribute("data-help-open", open);
    return () => document.documentElement.removeAttribute("data-help-open");
  }, [open]);

  const show = (on: boolean) => {
    setOpen(on);
    store("sessionStorage").set(OPEN, on ? "1" : null);
  };
  const go = useCallback(
    (next: Run | null) => {
      setRun(next);
      store("sessionStorage").set(RUNNING, next && `${next.key}|${next.step}`);
      const at = next && tasks.find((t) => t.key === next.key)?.steps[next.step]?.at;
      if (at && at !== `${location.pathname}${location.search}`) router.push(at);
    },
    [router, tasks],
  );
  const move = (to: number) => {
    if (!task || !run) return;
    if (to >= task.steps.length) return go(null);
    // Back to a step on one vehicle or device: only the browser still knows which one it was.
    if (to < run.step && task.steps[to].on && !isOn(task.steps[to], pathname)) router.back();
    go({ key: task.key, step: Math.max(0, to) });
  };

  return (
    <>
      <Button variant="ghost" size="sm" className={cn("gap-1.5 px-2", open && "bg-accent text-accent-foreground")} aria-expanded={open} aria-label="Help" onClick={() => show(!open)}>
        <CircleHelp className="size-4" />
        <span className="hidden sm:inline">Help</span>
      </Button>
      {open &&
        slot &&
        createPortal(
          <aside
            aria-label="Help"
            data-help
            className={cn(
              "bg-popover text-popover-foreground z-40 flex flex-col",
              "fixed inset-x-0 bottom-0 max-h-[70svh] rounded-t-2xl border-t shadow-2xl",
              slot.id === HELP_SLOT
                ? "md:static md:h-full md:max-h-none md:w-80 md:shrink-0 md:rounded-none md:border-t-0 md:border-l md:shadow-none"
                : "md:inset-x-auto md:top-14 md:right-0 md:max-h-none md:w-80 md:rounded-none md:border-t-0 md:border-l",
            )}
          >
            {lesson && playing ? (
              <LessonPlayer
                key={lesson.key}
                lesson={lesson}
                first={playing.stop}
                onStopChange={(stop) => play({ key: lesson.key, stop })}
                onDone={() => finish(lesson.key)}
                onLeave={() => play(null)}
                close={
                  <CloseButton
                    onClose={() => {
                      play(null);
                      show(false);
                    }}
                  />
                }
              />
            ) : task && run ? (
              <Steps key={task.key} task={task} step={Math.min(run.step, task.steps.length - 1)} pathname={pathname} onMove={move} onReturn={() => go(run)} onLeave={() => go(null)} onClose={() => show(false)} />
            ) : (
              <Browse tab={tab} setTab={setTab} hrefs={hrefs} tasks={tasks} lessons={lessons} done={done} onPlay={(key) => play({ key, stop: 0 })} pathname={pathname} onTask={(key) => go({ key, step: 0 })} onGo={(href) => router.push(href)} onClose={() => show(false)} />
            )}
          </aside>,
          slot,
        )}
    </>
  );
}

function CloseButton({ onClose }: { onClose: () => void }) {
  return (
    <button type="button" aria-label="Close help" onClick={onClose} className="hover:bg-accent -mr-1 shrink-0 rounded-md p-1.5">
      <X className="size-4" />
    </button>
  );
}

function Browse({
  tab,
  setTab,
  hrefs,
  tasks,
  lessons,
  done,
  onPlay,
  pathname,
  onTask,
  onGo,
  onClose,
}: {
  tab: Tab;
  setTab: (tab: Tab) => void;
  hrefs: readonly string[] | "tech";
  tasks: Task[];
  lessons: Lesson[];
  done: readonly string[];
  onPlay: (key: string) => void;
  pathname: string;
  onTask: (key: string) => void;
  onGo: (href: string) => void;
  onClose: () => void;
}) {
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<Explained[]>([]);
  const [name, setName] = useState("");
  const [lit, setLit] = useState<HTMLElement | null>(null);
  const [quiet, setQuiet] = useState(() => store("localStorage").get(EXPLAIN_OFF) === "1");
  const [kept, setKept] = useState<string[]>(() => (store("localStorage").get(KEPT) ?? "").split("\n").filter(Boolean));
  // The order changes when Help opens, not under the finger that presses a heart.
  const [first] = useState(kept);
  const faqs = useMemo(() => {
    const all = faqsFor(hrefs, pathname);
    return [...all.filter((f) => first.includes(f.q)), ...all.filter((f) => !first.includes(f.q))];
  }, [hrefs, pathname, first]);
  const keep = (q: string) => {
    const next = kept.includes(q) ? kept.filter((k) => k !== q) : [...kept, q];
    setKept(next);
    store("localStorage").set(KEPT, next.length ? next.join("\n") : null);
  };

  // Tabs, dialogs and new screens change what there is to explain, so the page is read again while this is open.
  useEffect(() => {
    let last = "";
    const read = () => {
      const main = document.querySelector("main");
      const items = main ? explainedOn(main, pathname) : [];
      const now = items.map((i) => i.title).join("|") + pathname;
      setName(main?.querySelector("h1")?.textContent?.trim() || "This screen");
      if (now !== last) setFound(items);
      last = now;
    };
    read();
    const timer = window.setInterval(read, 2_000);
    return () => window.clearInterval(timer);
  }, [pathname]);
  useEffect(() => {
    if (!lit) return;
    const timer = window.setTimeout(() => setLit(null), 3_500);
    return () => window.clearTimeout(timer);
  }, [lit]);

  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const hit = (...text: string[]) => words.every((w) => text.join(" ").toLowerCase().includes(w));
  const searching = words.length > 0;
  const showScreen = found.filter((f) => hit(f.title, f.text));
  const showTasks = tasks.filter((t) => hit(t.title, t.hint));
  const showFaqs = faqs.filter((f) => hit(f.q, f.a));
  const nothing = searching && !showScreen.length && !showTasks.length && !showFaqs.length;

  return (
    <>
      <div className="space-y-3 px-4 pt-3 pb-2">
        <div className="flex items-center justify-between">
          <h2 className="font-semibold">Help</h2>
          <CloseButton onClose={onClose} />
        </div>
        <label className="border-input focus-within:ring-ring/50 flex items-center gap-2 rounded-lg border px-2.5 focus-within:ring-2">
          <Search aria-hidden className="text-muted-foreground size-4 shrink-0" />
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="What do you want to know?" aria-label="Search help" className="h-9 w-full min-w-0 bg-transparent text-sm outline-none" />
        </label>
        {!searching && (
          <GlideTabs role="tablist" aria-label="Help" className="flex justify-between gap-2 border-b">
            {TABS.map(([key, label]) => (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={tab === key}
                onClick={() => setTab(key)}
                className={cn("-mb-px border-b-2 pb-2 text-sm font-medium", tab === key ? "border-primary" : "text-muted-foreground hover:text-foreground border-transparent")}
              >
                {label}
              </button>
            ))}
          </GlideTabs>
        )}
      </div>
      <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-4 pt-1 pb-5">
        {nothing && <p className="text-muted-foreground text-sm">Nothing found. Try another word.</p>}
        {!searching && tab === "screen" && (
          <div>
            <p className="font-medium">{name}</p>
            <p className="text-muted-foreground mt-1 text-sm">{(audienceOf(hrefs) === "client" && CLIENT_SCREENS[pathname]) || aboutScreen(pathname) || "Point at a button or a field to see what it does."}</p>
          </div>
        )}
        {(searching || tab === "screen") && showScreen.length > 0 && (
          <Part title="Press one to see where it is">
            <ul className="-mx-2">
              {showScreen.map((f) => (
                <li key={`${f.kind}-${f.title}`}>
                  <button
                    type="button"
                    onClick={() => {
                      f.el.scrollIntoView({ block: "center" });
                      setLit(f.el);
                    }}
                    className="hover:bg-accent w-full rounded-lg px-2 py-1.5 text-left text-sm"
                  >
                    <span className="block font-medium">{f.title}</span>
                    <span className="text-muted-foreground block text-xs leading-relaxed">{f.text}</span>
                  </button>
                </li>
              ))}
            </ul>
          </Part>
        )}
        {(searching || tab === "how") && showTasks.length > 0 && (
          <Part title="I will show you, step by step">
            <ul className="-mx-2">
              {showTasks.map((t) => (
                <li key={t.key}>
                  <button type="button" onClick={() => onTask(t.key)} className="hover:bg-accent flex w-full items-center gap-2 rounded-lg px-2 py-2 text-left">
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-medium">{t.title}</span>
                      <span className="text-muted-foreground block text-xs">{t.hint}</span>
                    </span>
                    <ArrowRight aria-hidden className="text-muted-foreground size-4 shrink-0" />
                  </button>
                </li>
              ))}
            </ul>
          </Part>
        )}
        {!searching && tab === "how" && !showTasks.length && <p className="text-muted-foreground text-sm">There are no step by step tasks for your account yet.</p>}
        {!searching && tab === "training" && <LessonList lessons={lessons} done={done} onPlay={onPlay} />}
        {(searching || tab === "faq") && showFaqs.length > 0 && (
          <div className="divide-y">
            {showFaqs.map((f) => (
              <Question key={f.q} faq={f} kept={kept.includes(f.q)} onKeep={() => keep(f.q)} canShow={!!f.task && tasks.some((t) => t.key === f.task)} elsewhere={!!f.at && !pathname.startsWith(f.at)} onTask={onTask} onGo={onGo} />
            ))}
          </div>
        )}
      </div>
      <label className="flex items-center justify-between gap-3 border-t px-4 py-2.5 text-xs">
        Explain buttons when I point at them
        <Switch
          checked={!quiet}
          onCheckedChange={(on) => {
            setQuiet(!on);
            store("localStorage").set(EXPLAIN_OFF, on ? null : "1");
          }}
        />
      </label>
      <Glow find={() => (lit?.isConnected ? lit : null)} />
    </>
  );
}

function Part({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-1.5">
      <h3 className="text-muted-foreground text-xs">{title}</h3>
      {children}
    </section>
  );
}

function Question({ faq, kept, onKeep, canShow, elsewhere, onTask, onGo }: { faq: Faq; kept: boolean; onKeep: () => void; canShow: boolean; elsewhere: boolean; onTask: (key: string) => void; onGo: (href: string) => void }) {
  return (
    <details className="group/q py-2.5">
      <summary className="flex cursor-pointer list-none items-start gap-2 text-sm font-medium [&::-webkit-details-marker]:hidden">
        <span className="flex-1">{faq.q}</span>
        <ChevronDown aria-hidden className="text-muted-foreground mt-0.5 size-4 shrink-0 transition-transform group-open/q:rotate-180" />
      </summary>
      <p className="text-muted-foreground mt-1.5 text-sm leading-relaxed">{faq.a}</p>
      <KeepHeart on={kept} onPress={onKeep} />
      {canShow ? (
        <Button size="sm" variant="outline" className="mt-2" onClick={() => onTask(faq.task!)}>
          Show me how <ArrowRight />
        </Button>
      ) : (
        faq.at &&
        elsewhere && (
          <Button size="sm" variant="outline" className="mt-2" onClick={() => onGo(faq.at!)}>
            Open this screen <ArrowRight />
          </Button>
        )
      )}
    </details>
  );
}

/** How long a step waits for something that may not be there before it moves on. */
const PATIENCE_MS = 3_000;
const targetOf = (step: Step) => (step.find ? findTarget(step.find) : null);

/** A task as a line of steps: done ones are ticked, the open one has its text. On a phone only the open step shows. */
function Steps({
  task,
  step,
  pathname,
  onMove,
  onReturn,
  onLeave,
  onClose,
}: {
  task: Task;
  step: number;
  pathname: string;
  onMove: (to: number) => void;
  onReturn: () => void;
  onLeave: () => void;
  onClose: () => void;
}) {
  const now = task.steps[step];
  const here = isOn(now, pathname);
  const last = step === task.steps.length - 1;
  const move = useRef(onMove);
  move.current = onMove;
  const list = useRef<HTMLOListElement>(null);
  // Keep the open step in view inside the column, without moving the page.
  useEffect(() => {
    const li = list.current?.querySelector<HTMLElement>("[aria-current]");
    if (li && list.current) list.current.scrollTop = li.offsetTop - list.current.offsetTop - 56;
  }, [step]);

  useEffect(() => {
    if (!here) return;
    const since = Date.now();
    let seen = false;
    const timer = window.setInterval(() => {
      const el = targetOf(now);
      if (el && !seen) el.scrollIntoView({ block: "center" });
      seen ||= !!el;
      if (!seen && now.optional && Date.now() - since > PATIENCE_MS) {
        window.clearInterval(timer);
        move.current(step + 1);
      }
    }, 200);
    // Pressing the lit link yourself counts as "Next".
    const click = (e: MouseEvent) => {
      if (now.press && e.isTrusted && targetOf(now)?.contains(e.target as Node)) move.current(step + 1);
    };
    document.addEventListener("click", click, true);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("click", click, true);
    };
  }, [here, now, step]);

  const next = () => {
    if (now.press && here) targetOf(now)?.click();
    onMove(step + 1);
  };
  return (
    <>
      <div className="flex items-start justify-between gap-2 px-4 pt-3 pb-2">
        <div className="min-w-0">
          <button type="button" onClick={onLeave} className="text-muted-foreground hover:text-foreground flex items-center gap-1 text-xs">
            <ArrowLeft className="size-3" /> All help
          </button>
          <h2 className="mt-1 font-semibold">{task.title}</h2>
        </div>
        <CloseButton onClose={onClose} />
      </div>
      <ol ref={list} className="min-h-0 flex-1 overflow-y-auto px-4 pt-2 pb-4">
        {task.steps.map((s, i) => {
          const on = i === step;
          const done = i < step;
          return (
            <li key={s.title} aria-current={on ? "step" : undefined} className={cn("relative gap-3 pb-4 last:pb-0", on ? "flex" : "hidden md:flex")}>
              {i < task.steps.length - 1 && <span aria-hidden className={cn("absolute top-6 bottom-0 left-3 hidden w-px md:block", done ? "bg-primary" : "bg-border")} />}
              <span
                aria-hidden
                className={cn(
                  "z-[1] flex size-6 shrink-0 items-center justify-center rounded-full border text-xs tabular-nums",
                  on ? "help-now border-primary bg-primary text-primary-foreground" : done ? "border-primary text-primary" : "text-muted-foreground",
                )}
              >
                {done ? <Check className="size-3.5" /> : i + 1}
              </span>
              <div className="min-w-0 flex-1 pt-0.5" aria-live={on ? "polite" : undefined}>
                <p className={cn("text-sm", on ? "font-medium" : "text-muted-foreground")}>{s.title}</p>
                {on && <p className="text-muted-foreground mt-1 text-sm leading-relaxed">{s.text}</p>}
              </div>
            </li>
          );
        })}
      </ol>
      <div className="flex items-center gap-2 border-t px-4 py-3">
        <Button size="sm" variant="ghost" disabled={step === 0} onClick={() => onMove(step - 1)}>
          Back
        </Button>
        <span className="text-muted-foreground flex-1 text-center text-xs tabular-nums">
          {step + 1} of {task.steps.length}
        </span>
        {here || !now.at ? (
          <Button size="sm" onClick={next}>
            {last ? "Finish" : "Next"} {!last && <ArrowRight />}
          </Button>
        ) : (
          <Button size="sm" onClick={onReturn}>
            Go to this step
          </Button>
        )}
      </div>
      <Glow find={() => (here ? targetOf(now) : null)} />
    </>
  );
}

/** A soft light around one thing on the page. It covers nothing and lets every press through. */
function Glow({ find }: { find: () => HTMLElement | null }) {
  const [box, setBox] = useState<Box | null>(null);
  const look = useRef(find);
  look.current = find;
  useEffect(() => {
    let last = "";
    const read = () => {
      const el = look.current();
      const r = el?.getBoundingClientRect();
      const page = el?.closest("main")?.getBoundingClientRect();
      // Scrolled away under the top bar: no light there.
      const seen = r && r.width > 0 && (!page || (r.bottom > page.top && r.top < page.bottom));
      const now = seen ? [r.left, r.top, r.width, r.height].map(Math.round).join() : "";
      if (now === last) return;
      last = now;
      setBox(seen ? { left: r.left, top: r.top, width: r.width, height: r.height } : null);
    };
    read();
    const timer = window.setInterval(read, 100);
    window.addEventListener("scroll", read, true);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("scroll", read, true);
    };
  }, []);
  if (!box) return null;
  return createPortal(<div aria-hidden data-help-glow className="help-glow" style={{ left: box.left - 5, top: box.top - 5, width: box.width + 10, height: box.height + 10 }} />, document.body);
}
