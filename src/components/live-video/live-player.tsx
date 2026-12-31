"use client";

import { useEffect, useRef, useState } from "react";
import { Loader2, Maximize, Minimize, Pause, Play, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { LIVE_MINUTES, liveVideoPath } from "@/modules/tower/live.rules";

/** The parts of Jessibuca (public/jessibuca, MIT) used here. Browsers cannot play the H.265 video of the cameras themselves. */
type JessibucaPlayer = {
  on(event: "load" | "start" | "timeout" | "error", callback: () => void): void;
  play(url: string): Promise<void>;
  resize(): void;
  destroy(): Promise<void>;
};
type JessibucaConfig = {
  container: HTMLElement;
  decoder: string;
  videoBuffer: number;
  hasAudio: boolean;
  isNotMute: boolean;
  isResize: boolean;
  openWebglAlignment: boolean;
  loadingTimeout: number;
  heartTimeout: number;
  loadingTimeoutReplay: boolean;
  heartTimeoutReplay: boolean;
  wasmDecodeErrorReplay: boolean;
};
declare global {
  interface Window {
    Jessibuca?: new (config: JessibucaConfig) => JessibucaPlayer;
  }
}

type State = { is: "connecting" } | { is: "playing" } | { is: "failed" | "ended"; text: string };

const LIMIT = LIVE_MINUTES * 60_000;
const HIDDEN_MS = 30_000;
const failed = (text: string): State => ({ is: "failed", text });
const TIME_UP: State = { is: "ended", text: "Stopped to save the vehicle's SIM data." };
const HIDDEN: State = { is: "ended", text: "Stopped because this page was not on the screen." };
const NO_PLAYER = failed("The video player did not load. Check your internet and try again.");
const NO_SERVER = failed("Could not reach FieldServe. Check your internet and try again.");
const NO_ANSWER = failed("The camera did not answer. The vehicle may be offline or parked.");
const NO_VIDEO = failed("No video came from this camera. The vehicle may be offline, or it may not have this camera.");
const LOST = failed("The video stopped coming. The vehicle may have lost its network.");

let script: Promise<void> | null = null;
/** Once for all cameras, and only when somebody watches. */
function loadScript() {
  if (window.Jessibuca) return Promise.resolve();
  script ??= new Promise<void>((resolve, reject) => {
    const el = document.createElement("script");
    el.src = "/jessibuca/jessibuca.js";
    el.onload = () => resolve();
    el.onerror = () => {
      script = null;
      el.remove();
      reject(new Error("The player did not load."));
    };
    document.head.append(el);
  });
  return script;
}

const STREAMS = "/jessibuca/open-stream-";
const streams = new Map<string, Response>();
let count = 0;
let listening = false;

/**
 * Jessibuca opens an address by itself and does not say why that failed. So the player here opens the camera, reads the
 * answer, and gives the open stream to Jessibuca under a made-up address. Each stream is given once: when Jessibuca
 * wants to open it again, it gets nothing, so it can never start a second one.
 */
function handOver(stream: Response) {
  if (!listening) {
    listening = true;
    const real = window.fetch;
    window.fetch = (input, init) => {
      if (typeof input !== "string" || !input.startsWith(location.origin + STREAMS)) return real.call(window, input, init);
      const open = streams.get(input);
      streams.delete(input);
      return open ? Promise.resolve(open) : Promise.reject(new DOMException("This stream is closed.", "AbortError"));
    };
  }
  const url = `${location.origin}${STREAMS}${++count}`;
  streams.set(url, stream);
  return url;
}

/** Opens one camera inside `host`. The answer closes it: the player, its worker and the stream. */
function openCamera(host: HTMLElement, path: string, show: (state: State) => void) {
  const abort = new AbortController();
  const box = document.createElement("div");
  box.className = "size-full";
  host.append(box);
  let player: JessibucaPlayer | undefined;
  let url = "";
  let closed = false;
  let playing = false;
  let wait = 0;
  let limit = 0;
  let hidden = 0;
  const size = new ResizeObserver(() => playing && player?.resize());

  const close = () => {
    if (closed) return;
    closed = true;
    for (const t of [begin, wait, limit, hidden]) window.clearTimeout(t);
    document.removeEventListener("visibilitychange", onHide);
    window.removeEventListener("pagehide", onLeave);
    size.disconnect();
    streams.delete(url);
    abort.abort();
    void Promise.resolve(player?.destroy())
      .catch(() => undefined)
      .finally(() => box.remove());
  };
  const stop = (state: State) => {
    if (closed) return;
    close();
    show(state);
  };
  /** Gives up when the next step takes longer than this. */
  const within = (seconds: number, state: State) => {
    window.clearTimeout(wait);
    wait = window.setTimeout(() => stop(state), seconds * 1000);
  };
  const broke = () => stop(playing ? LOST : NO_VIDEO);
  const onLeave = () => stop(HIDDEN);
  const onHide = () => {
    window.clearTimeout(hidden);
    if (document.hidden) hidden = window.setTimeout(onLeave, HIDDEN_MS);
  };

  const start = async () => {
    // The player first: without it no stream is opened, so no SIM data is used.
    within(30, NO_PLAYER);
    try {
      await loadScript();
    } catch {
      return stop(NO_PLAYER);
    }
    if (closed || !window.Jessibuca) return stop(NO_PLAYER);
    const p = (player = new window.Jessibuca({
      container: box,
      decoder: "/jessibuca/decoder.js",
      videoBuffer: 0.2,
      hasAudio: false,
      isNotMute: false,
      isResize: true,
      openWebglAlignment: true,
      loadingTimeout: 60,
      heartTimeout: 10,
      // Jessibuca opens the stream again by itself unless told not to.
      loadingTimeoutReplay: false,
      heartTimeoutReplay: false,
      wasmDecodeErrorReplay: false,
    }));
    p.on("error", broke);
    p.on("timeout", broke);
    p.on("start", () => {
      if (closed || playing) return;
      playing = true;
      window.clearTimeout(wait);
      show({ is: "playing" });
    });
    await new Promise<void>((ready) => p.on("load", ready));
    if (closed) return;

    within(40, NO_ANSWER);
    const openedAt = Date.now();
    let res: Response;
    try {
      res = await fetch(path, { signal: abort.signal, cache: "no-store" });
    } catch {
      return stop(NO_SERVER);
    }
    if (!res.ok || !res.body || res.headers.get("content-type")?.includes("json")) {
      const said: { message?: unknown } | null = await res.json().catch(() => null);
      return stop(typeof said?.message === "string" && said.message ? failed(said.message) : NO_VIDEO);
    }
    if (closed) return;

    within(20, NO_VIDEO);
    limit = window.setTimeout(() => stop(TIME_UP), LIMIT);
    // The server counts the same minutes, so its end can come a moment before ours.
    const onEnd = () => (Date.now() - openedAt > LIMIT - 20_000 ? stop(TIME_UP) : broke());
    url = handOver(new Response(res.body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({ flush: onEnd }))));
    p.play(url).catch(broke);
  };

  document.addEventListener("visibilitychange", onHide);
  window.addEventListener("pagehide", onLeave);
  onHide();
  size.observe(host);
  // A moment later: React's strict mode opens and closes everything once before the real start.
  const begin = window.setTimeout(() => void start().catch(broke), 0);
  return close;
}

/**
 * One camera, live. It opens when it is on the page and closes when it is taken off. Pause closes the stream too, so that
 * no SIM data is used; Play opens it again, at the picture of that moment.
 */
export function LivePlayer({ vehicleId, channel, label }: { vehicleId: string; channel: number; label: string }) {
  const [turn, setTurn] = useState(0);
  const path = liveVideoPath(vehicleId, channel);
  return <Screen key={`${path} ${turn}`} path={path} label={label} again={() => setTurn(turn + 1)} />;
}

function Screen({ path, label, again }: { path: string; label: string; again: () => void }) {
  const frame = useRef<HTMLDivElement>(null);
  const host = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<State>({ is: "connecting" });
  const [full, setFull] = useState(false);
  const [paused, setPaused] = useState(false);
  const running = !paused && (state.is === "playing" || state.is === "connecting");

  useEffect(() => (host.current && !paused ? openCamera(host.current, path, setState) : undefined), [path, paused]);
  useEffect(() => {
    const onChange = () => setFull(!!frame.current && document.fullscreenElement === frame.current);
    document.addEventListener("fullscreenchange", onChange);
    return () => document.removeEventListener("fullscreenchange", onChange);
  }, []);
  const fullScreen = () => void (full ? document.exitFullscreen() : frame.current?.requestFullscreen())?.catch(() => undefined);

  return (
    <div ref={frame} role="group" aria-label={label} className="relative aspect-video min-h-44 w-full overflow-hidden rounded-lg border bg-black text-white">
      <div ref={host} className="absolute inset-0" />
      {(paused || state.is !== "playing") && (
        <div role="status" className="absolute inset-0 flex flex-col items-center justify-center gap-2 overflow-y-auto px-3 pt-9 pb-2 text-center text-xs sm:text-sm">
          {paused ? (
            <>
              <p>Paused. No SIM data is used.</p>
              <Button size="sm" variant="secondary" onClick={again}>
                <Play /> Play
              </Button>
            </>
          ) : state.is === "connecting" || state.is === "playing" ? (
            <>
              <Loader2 className="size-6 animate-spin" />
              <p>Connecting to the camera. This can take 15 seconds.</p>
            </>
          ) : (
            <>
              <p className="max-w-sm">{state.text}</p>
              <Button size="sm" variant="secondary" onClick={again}>
                <RotateCcw /> {state.is === "ended" ? "Watch again" : "Try again"}
              </Button>
            </>
          )}
        </div>
      )}
      <p className="absolute top-2 left-2 rounded bg-black/60 px-2 py-0.5 text-xs font-medium">{label}</p>
      {running && (
        <Button
          size="icon"
          variant="ghost"
          onClick={() => setPaused(true)}
          aria-label={`Pause ${label}`}
          title="Pause"
          className="absolute bottom-2 left-2 bg-black/60 text-white hover:bg-black/80 hover:text-white"
        >
          <Pause />
        </Button>
      )}
      {/* An iPhone has no full screen for this kind of video. */}
      {(full || (running && state.is === "playing" && document.fullscreenEnabled)) && (
        <Button
          size="icon"
          variant="ghost"
          onClick={fullScreen}
          aria-label={full ? "Leave full screen" : "Full screen"}
          className="absolute right-2 bottom-2 bg-black/60 text-white hover:bg-black/80 hover:text-white"
        >
          {full ? <Minimize /> : <Maximize />}
        </Button>
      )}
    </div>
  );
}
