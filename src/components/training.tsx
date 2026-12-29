"use client";

import { ArrowLeft, Check, MousePointer2, Pause, Play, SkipBack, SkipForward, Volume2, VolumeX } from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Button } from "@/components/ui/button";
import { explainedOn, findTarget } from "@/lib/explain-dom";
import { minutesOf, onStop, readingMs, type Lesson, type Scene, type Stop } from "@/lib/training";
import { cn } from "@/lib/utils";

/** A page gets this many scenes at least, as long as it has buttons that explain themselves (lib/glossary.ts). */
const SCENES_PER_PAGE = 5;
const LOOK_EVERY_MS = 150;
/** The page must stay the same this long before the tour points at it. */
const SETTLED_MS = 700;
/** A page that takes longer, or a link that is not there, is skipped. */
const PAGE_WAIT_MS = 12_000;
const LINK_WAIT_MS = 2_500;
const SPEEDS = [1, 1.5, 2] as const;

const here = (stop: Stop) => onStop(stop, location.pathname, location.search);
const heading = { css: "main h1" };

/** What to light up: for the title of a section, the whole section, as long as it fits on the screen. */
function areaOf(scene: Scene): HTMLElement | null {
  const el = scene.find ? findTarget(scene.find) : null;
  const part = el?.matches("h2,h3,[data-slot=card-title]") ? el.closest<HTMLElement>("section,[data-slot=card]") : null;
  return part && part.offsetHeight < window.innerHeight * 0.6 ? part : el;
}

/** The page's own scenes that are really on the screen, then buttons that explain themselves until there are enough. */
function scenesOf(stop: Stop): Scene[] {
  const scenes: Scene[] = [{ title: stop.title, text: stop.about, find: heading }, ...stop.scenes.filter((s) => s.find && findTarget(s.find))];
  const used = new Set(scenes.map((s) => s.title.toLowerCase()));
  const lit = new Set(scenes.map((s) => s.find && findTarget(s.find)));
  const main = document.querySelector("main");
  for (const e of main ? explainedOn(main, location.pathname) : []) {
    if (scenes.length >= SCENES_PER_PAGE) break;
    if (used.has(e.title.toLowerCase()) || lit.has(e.el) || e.el.closest("nav,tbody")) continue;
    // A link says its number too ("In stock 12"); the caption does not need it.
    scenes.push({ title: e.title.replace(/\s+[\d.,%]+$/, ""), text: e.text, find: { text: e.title } });
  }
  return scenes;
}

/** The list of lessons in the Help column. */
export function LessonList({ lessons, done, onPlay }: { lessons: Lesson[]; done: readonly string[]; onPlay: (key: string) => void }) {
  const count = lessons.filter((l) => done.includes(l.key)).length;
  const next = lessons.find((l) => !done.includes(l.key)) ?? lessons[0];
  const groups = [...new Set(lessons.map((l) => l.group))];
  if (!next) return null;
  return (
    <div className="space-y-5">
      <div className="space-y-3">
        <p className="text-muted-foreground text-sm">A tour of every page you can open. It plays by itself and only looks: nothing is saved or sent.</p>
        <Button className="w-full" onClick={() => onPlay(next.key)}>
          <Play /> {count === 0 ? "Play from the start" : count === lessons.length ? "Play again" : "Continue"}
        </Button>
        <Bar value={count / lessons.length} label={`${count} of ${lessons.length} done`} />
      </div>
      {groups.map((g) => (
        <section key={g} className="space-y-1">
          <h3 className="text-muted-foreground text-xs">{g}</h3>
          <ul className="-mx-2">
            {lessons
              .filter((l) => l.group === g)
              .map((l) => (
                <li key={l.key}>
                  <button type="button" onClick={() => onPlay(l.key)} className="hover:bg-accent flex w-full items-center gap-2.5 rounded-lg px-2 py-2 text-left">
                    <span className={cn("flex size-6 shrink-0 items-center justify-center rounded-full border", done.includes(l.key) && "border-primary text-primary")}>
                      {done.includes(l.key) ? <Check aria-label="Done" className="size-3.5" /> : <Play aria-hidden className="size-3" />}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-medium">{l.title}</span>
                      <span className="text-muted-foreground block text-xs">{l.hint}</span>
                    </span>
                    <span className="text-muted-foreground shrink-0 text-xs tabular-nums">{minutesOf(l)} min</span>
                  </button>
                </li>
              ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

function Bar({ value, label }: { value: number; label: string }) {
  return (
    <div className="space-y-1">
      <div role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(value * 100)} className="bg-muted h-1.5 overflow-hidden rounded-full">
        <div className="bg-primary h-full rounded-full transition-[width] duration-300 motion-reduce:transition-none" style={{ width: `${value * 100}%` }} />
      </div>
      <p className="text-muted-foreground text-xs tabular-nums">{label}</p>
    </div>
  );
}

/**
 * Plays one lesson: opens its pages one after the other, points at things and shows a caption for each.
 * It pauses as soon as the person uses the page themselves. It only follows links, so it cannot change anything.
 */
export function LessonPlayer({ lesson, first, onStopChange, onDone, onLeave, close }: { lesson: Lesson; first: number; onStopChange: (stop: number) => void; onDone: () => void; onLeave: () => void; close: React.ReactNode }) {
  const router = useRouter();
  const [at, setAt] = useState(Math.min(first, lesson.stops.length - 1));
  const [scenes, setScenes] = useState<Scene[] | null>(null);
  const [scene, setScene] = useState(0);
  const [playing, setPlaying] = useState(true);
  const [speed, setSpeed] = useState<(typeof SPEEDS)[number]>(1);
  const [voice, setVoice] = useState(false);
  /** Changes when the page of this stop must be opened again. */
  const [again, setAgain] = useState(0);
  const way = useRef<1 | -1>(1);
  const stop = lesson.stops[at];
  const now = scenes?.[scene];

  const calls = useRef({ onStopChange, onDone });
  calls.current = { onStopChange, onDone };
  const toStop = useCallback(
    (to: number, direction: 1 | -1) => {
      way.current = direction;
      if (to >= lesson.stops.length) return calls.current.onDone();
      const next = Math.max(0, to);
      if (to < 0) way.current = 1;
      setScenes(null);
      setScene(0);
      setAt(next);
      setAgain((n) => n + 1);
      calls.current.onStopChange(next);
    },
    [lesson],
  );

  // Opens the page of this stop, waits until it stands still, then reads what can be shown on it.
  useEffect(() => {
    const since = Date.now();
    const from = location.pathname;
    let asked = "";
    let same = "";
    let still = Date.now();
    const go = (href: string) => {
      if (asked !== href) router.push(href);
      asked = href;
    };
    const timer = window.setInterval(() => {
      const waited = Date.now() - since;
      // Some menu entries lead to another page: where they end up is then the page to show.
      const led = !stop.open && asked !== "" && location.pathname !== from && waited > LINK_WAIT_MS;
      if (here(stop) || led) {
        const main = document.querySelector("main");
        const text = `${location.pathname}${main?.querySelector("h1")?.textContent ?? ""}${main?.innerText.length}`;
        if (text !== same) still = Date.now();
        same = text;
        const ready = main?.querySelector("h1") && Date.now() - still > SETTLED_MS;
        if (!ready && waited < PAGE_WAIT_MS) return;
        window.clearInterval(timer);
        setScenes(scenesOf(stop));
        return;
      }
      if (!stop.open) go(stop.at);
      else if (location.pathname === stop.at.split("?")[0]) {
        const link = document.querySelector<HTMLAnchorElement>(stop.open.css);
        if (link && link.origin === location.origin) go(link.pathname + link.search);
      } else if (!asked) go(stop.at);
      const missing = stop.open && location.pathname === stop.at.split("?")[0] && !document.querySelector(stop.open.css);
      if (waited > (missing ? LINK_WAIT_MS : PAGE_WAIT_MS)) {
        window.clearInterval(timer);
        toStop(at + way.current, way.current);
      }
    }, LOOK_EVERY_MS);
    return () => window.clearInterval(timer);
  }, [stop, at, again, router, toStop]);

  const move = useCallback(
    (by: 1 | -1) => {
      const to = scene + by;
      if (scenes && to >= 0 && to < scenes.length) setScene(to);
      else toStop(at + by, by);
    },
    [scene, scenes, at, toStop],
  );

  // Bring what is explained into view.
  useEffect(() => {
    const el = now && areaOf(now);
    if (!el || !el.closest("main")) return;
    const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    el.scrollIntoView({ block: el.offsetHeight > window.innerHeight / 2 ? "start" : "center", behavior: calm ? "auto" : "smooth" });
  }, [now]);

  // The clock: a caption stays as long as it takes to read, or until the voice has finished.
  useEffect(() => {
    if (!playing || !now) return;
    let over = false;
    const next = () => {
      if (over) return;
      over = true;
      move(1);
    };
    const speaks = voice && "speechSynthesis" in window;
    if (speaks) {
      const say = new SpeechSynthesisUtterance(`${now.title}. ${now.text}`);
      say.lang = "en";
      say.rate = speed;
      say.onend = next;
      window.speechSynthesis.cancel();
      window.speechSynthesis.speak(say);
    }
    // With the voice this is only a safety net, for a browser that never says it has finished.
    const timer = window.setTimeout(next, (readingMs(now) * (speaks ? 3 : 1)) / speed);
    return () => {
      over = true;
      window.clearTimeout(timer);
      if (speaks) window.speechSynthesis.cancel();
    };
  }, [playing, now, speed, voice, move]);

  // The person takes over, or looks at another browser tab: wait for them.
  useEffect(() => {
    const own = (e: Event) => {
      if (e.isTrusted && !(e.target as Element | null)?.closest?.("[data-help]")) setPlaying(false);
    };
    const hidden = () => document.hidden && setPlaying(false);
    window.addEventListener("pointerdown", own, true);
    window.addEventListener("keydown", own, true);
    document.addEventListener("visibilitychange", hidden);
    return () => {
      window.removeEventListener("pointerdown", own, true);
      window.removeEventListener("keydown", own, true);
      document.removeEventListener("visibilitychange", hidden);
    };
  }, []);

  /** Where the scenes were read: a menu entry can end up at another address than its own. */
  const shownAt = useRef("");
  useEffect(() => {
    if (scenes) shownAt.current = location.pathname;
  }, [scenes]);
  /** Back to the page of this stop when the person went somewhere else. */
  const comeBack = () => {
    if (!scenes || here(stop) || shownAt.current === location.pathname) return;
    setScenes(null);
    setScene(0);
    setAgain((n) => n + 1);
  };

  const progress = (at + (scenes ? (scene + 1) / scenes.length : 0)) / lesson.stops.length;
  return (
    <>
      <div className="flex items-start justify-between gap-2 px-4 pt-3 pb-2">
        <div className="min-w-0">
          <button type="button" onClick={onLeave} className="text-muted-foreground hover:text-foreground flex items-center gap-1 text-xs">
            <ArrowLeft className="size-3" /> All training
          </button>
          <h2 className="mt-1 font-semibold">{lesson.title}</h2>
        </div>
        {close}
      </div>
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 pt-1 pb-4">
        <Bar value={Math.min(1, progress)} label={`Page ${at + 1} of ${lesson.stops.length}: ${stop.title}`} />
        <div aria-live="polite" className="bg-muted/50 min-h-32 space-y-1.5 rounded-xl border p-4">
          {now ? (
            <>
              <p className="text-base font-semibold">{now.title}</p>
              <p className="text-sm leading-relaxed">{now.text}</p>
            </>
          ) : (
            <p className="text-muted-foreground text-sm">Opening {stop.title}...</p>
          )}
        </div>
        {!playing && <p className="text-muted-foreground text-xs">Paused. Try the page yourself, then press Play to go on.</p>}
        <ol className="hidden space-y-0.5 md:block">
          {lesson.stops.map((s, i) => (
            <li key={`${s.at}|${s.title}`}>
              <button
                type="button"
                aria-current={i === at ? "step" : undefined}
                onClick={() => toStop(i, 1)}
                className={cn("hover:bg-accent flex w-full items-center gap-2 rounded-md px-2 py-1 text-left text-sm", i === at ? "font-medium" : "text-muted-foreground")}
              >
                <span aria-hidden className={cn("size-1.5 shrink-0 rounded-full", i === at ? "bg-primary help-now" : i < at ? "bg-primary/50" : "bg-border")} />
                {s.title}
              </button>
            </li>
          ))}
        </ol>
      </div>
      <div className="flex items-center gap-1 border-t px-3 py-3">
        <Button size="icon" variant="ghost" aria-label="Back" title="Back" disabled={at === 0 && scene === 0} onClick={() => move(-1)}>
          <SkipBack />
        </Button>
        <Button
          size="icon"
          aria-label={playing ? "Pause" : "Play"}
          title={playing ? "Pause" : "Play"}
          className="rounded-full"
          onClick={() => {
            if (!playing) comeBack();
            setPlaying(!playing);
          }}
        >
          {playing ? <Pause /> : <Play />}
        </Button>
        <Button size="icon" variant="ghost" aria-label="Next" title="Next" onClick={() => move(1)}>
          <SkipForward />
        </Button>
        <span className="flex-1" />
        <Button size="sm" variant="ghost" aria-label={`Speed ${speed} times`} title="Speed" className="tabular-nums" onClick={() => setSpeed(SPEEDS[(SPEEDS.indexOf(speed) + 1) % SPEEDS.length])}>
          {speed}x
        </Button>
        <Button size="icon" variant="ghost" aria-pressed={voice} aria-label="Read aloud" title={voice ? "Voice off" : "Read aloud"} onClick={() => setVoice(!voice)}>
          {voice ? <Volume2 /> : <VolumeX />}
        </Button>
      </div>
      <Spotlight scene={now} />
    </>
  );
}

type Area = { left: number; top: number; width: number; height: number };

/** Lights up what the caption is about and dims the rest of the page a little. It lets every press through. */
function Spotlight({ scene }: { scene?: Scene }) {
  const [view, setView] = useState<{ spot: Area; page: Area | null } | null>(null);
  useEffect(() => {
    let last = "";
    const read = () => {
      const el = scene ? areaOf(scene) : null;
      const r = el?.getBoundingClientRect();
      const m = el?.closest("main")?.getBoundingClientRect();
      // Only the part of the page that can be seen.
      const top = Math.max(0, m?.top ?? 0);
      const page = m ? { left: m.left, top, width: m.width, height: Math.min(window.innerHeight, m.bottom) - top } : null;
      const seen = r && r.width > 0 && (!page || (r.bottom > page.top && r.top < page.top + page.height));
      const spot = seen ? { left: r.left - 6, top: r.top - 6, width: r.width + 12, height: r.height + 12 } : null;
      const text = JSON.stringify([spot, page]);
      if (text === last) return;
      last = text;
      setView(spot ? { spot, page } : null);
    };
    read();
    const timer = window.setInterval(read, 80);
    return () => window.clearInterval(timer);
  }, [scene]);
  if (!view) return null;
  const { spot } = view;
  const page = view.page ?? { left: 0, top: 0, width: window.innerWidth, height: window.innerHeight };
  // The arrow stays inside the page, also on a table that is longer than the screen.
  const tip = { left: Math.min(spot.left - page.left + Math.min(spot.width / 2, 160), page.width - 28), top: Math.min(spot.top - page.top + Math.min(spot.height - 8, 120), page.height - 32) };
  return createPortal(
    <div aria-hidden data-training-spot className="training-page" style={page}>
      <div className={cn("training-spot", view.page && "training-dim")} style={{ left: spot.left - page.left, top: spot.top - page.top, width: spot.width, height: spot.height }} />
      <MousePointer2 className="training-arrow" style={tip} />
    </div>,
    document.body,
  );
}
