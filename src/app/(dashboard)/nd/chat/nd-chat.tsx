"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { Bot, ClipboardList, Factory, FileText, Loader2, MessagesSquare, Mic, Paperclip, Pause, Play, Send, Square, Trash2, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import type { NdMessageDto } from "@/modules/nd/nd.schema";
import type { NdSite } from "@/modules/nd/nd.source";

const POLL_MS = 4000;

/** "3PL (PSW) (0706)" → { name: "3PL (PSW)", code: "0706" }; a name without a code in brackets stays whole. */
function splitSite(full: string): { name: string; code: string | null } {
  const m = /^(.*\S)\s*\(([^()]+)\)$/.exec(full);
  return m ? { name: m[1], code: m[2] } : { name: full, code: null };
}

/** Two letters for a round badge: "3PL (PSW)" → "3P", "SKP-4596" → "SK", "Ali Khan" → "AK". */
function initials(name: string) {
  const words = name.replace(/[^A-Za-z0-9 ]/g, " ").trim().split(/\s+/).filter(Boolean);
  const first = words[0] ?? "?";
  const second = words[1]?.[0];
  return (first[0] + (second && /[A-Za-z]/.test(second) ? second : (first[1] ?? ""))).toUpperCase();
}

/** One of a few calm colours per plant, so each plant's badge is recognisable. */
const BADGE_COLOURS = [
  "bg-emerald-600",
  "bg-sky-600",
  "bg-violet-600",
  "bg-amber-600",
  "bg-rose-600",
  "bg-teal-600",
  "bg-indigo-600",
  "bg-orange-600",
];
const badgeColour = (code: string) => BADGE_COLOURS[[...code].reduce((a, c) => a + c.charCodeAt(0), 0) % BADGE_COLOURS.length];
const fileUrl = (id: string, thumb = false) => `/api/v1/attachments/${id}?inline=1${thumb ? "&thumb=1" : ""}`;

/** The best recording format this browser supports (Chrome/Android: webm, Safari/iOS: mp4). */
function recorderType() {
  if (typeof MediaRecorder === "undefined") return "";
  return ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg"].find((t) => MediaRecorder.isTypeSupported(t)) ?? "";
}

/**
 * WhatsApp-style chat of one plant. New messages arrive by asking the server every few seconds. Text, a photo or
 * document, and voice notes recorded with the microphone are kept exactly as sent.
 */
export function NdChat({
  sites,
  site,
  initial,
  counts,
  timeZone,
  isGate,
}: {
  sites: NdSite[];
  site: string;
  initial: NdMessageDto[];
  counts: Record<string, number>;
  timeZone: string;
  isGate: boolean;
}) {
  const [messages, setMessages] = useState<NdMessageDto[]>(initial);
  const [text, setText] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [sending, setSending] = useState(false);
  const [recording, setRecording] = useState<{ started: number; stream: MediaStream } | null>(null);
  const [elapsed, setElapsed] = useState(0);
  const recorder = useRef<MediaRecorder | null>(null);
  const chunks = useRef<Blob[]>([]);
  /** What happens when the recorder stops: thrown away or sent. */
  const after = useRef<"discard" | "send">("send");
  /** ■ pauses the recording (like WhatsApp); the mic button carries on, Send sends it. */
  const [paused, setPaused] = useState(false);
  /** Recorded time before the current stretch (ms), and when the current stretch began (null while paused). */
  const recordedMs = useRef(0);
  const stretchStart = useRef<number | null>(null);
  const bottom = useRef<HTMLDivElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const last = useRef<string | undefined>(initial.at(-1)?.createdAt);

  const add = useCallback((more: NdMessageDto[]) => {
    if (!more.length) return;
    setMessages((cur) => {
      const seen = new Set(cur.map((m) => m.id));
      const next = [...cur, ...more.filter((m) => !seen.has(m.id))];
      last.current = next.at(-1)?.createdAt;
      return next;
    });
  }, []);

  const poll = useCallback(async () => {
    if (!site) return;
    const qs = new URLSearchParams({ site, ...(last.current ? { after: last.current } : {}) });
    try {
      const res = await fetch(`/api/v1/nd/messages?${qs}`, { cache: "no-store" });
      const json = (await res.json()) as { success?: boolean; data?: NdMessageDto[] };
      if (res.ok && json.success) add(json.data ?? []);
    } catch {
      // Offline for a moment: the next poll tries again.
    }
  }, [site, add]);

  useEffect(() => {
    const t = setInterval(() => {
      if (document.visibilityState === "visible") void poll();
    }, POLL_MS);
    return () => clearInterval(t);
  }, [poll]);

  useEffect(() => {
    bottom.current?.scrollIntoView({ block: "end" });
  }, [messages.length]);

  useEffect(() => {
    if (!recording) return;
    const t = setInterval(
      () => setElapsed(Math.floor((recordedMs.current + (stretchStart.current ? Date.now() - stretchStart.current : 0)) / 1000)),
      250,
    );
    return () => clearInterval(t);
  }, [recording]);

  async function send(body: string, attachment: File | null) {
    if (!site || (!body.trim() && !attachment)) return;
    setSending(true);
    try {
      const form = new FormData();
      form.set("site", site);
      form.set("body", body);
      if (attachment) form.set("file", attachment);
      const res = await fetch("/api/v1/nd/messages", { method: "POST", body: form });
      const json = (await res.json().catch(() => ({}))) as { success?: boolean; message?: string };
      if (!res.ok || !json.success) {
        toast.error(json.message ?? "The message was not sent.");
        return false;
      }
      await poll();
      return true;
    } catch {
      toast.error("Could not reach the server. The message was not sent.");
      return false;
    } finally {
      setSending(false);
    }
  }

  async function submit() {
    if (await send(text, file)) {
      setText("");
      setFile(null);
      if (fileInput.current) fileInput.current.value = "";
    }
  }

  async function startRecording() {
    const type = recorderType();
    if (!navigator.mediaDevices?.getUserMedia || !type) {
      toast.error("Voice notes are not supported in this browser.");
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const rec = new MediaRecorder(stream, { mimeType: type });
      chunks.current = [];
      after.current = "send";
      rec.ondataavailable = (e) => e.data.size && chunks.current.push(e.data);
      rec.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        setRecording(null);
        if (after.current === "discard" || !chunks.current.length) return;
        const base = type.split(";")[0];
        const ext = base === "audio/mp4" ? "m4a" : base === "audio/ogg" ? "ogg" : "webm";
        const note = new File(chunks.current, `voice-note.${ext}`, { type: base });
        void send("", note);
      };
      recorder.current = rec;
      rec.start();
      setElapsed(0);
      recordedMs.current = 0;
      stretchStart.current = Date.now();
      setPaused(false);
      setRecording({ started: Date.now(), stream });
    } catch {
      toast.error("Allow the microphone to record a voice note.");
    }
  }

  const stopRecording = (then: "discard" | "send") => {
    after.current = then;
    recorder.current?.stop();
    setPaused(false);
  };

  const pauseRecording = () => {
    if (recorder.current?.state !== "recording") return;
    recorder.current.pause();
    if (stretchStart.current) recordedMs.current += Date.now() - stretchStart.current;
    stretchStart.current = null;
    setPaused(true);
  };

  const resumeRecording = () => {
    if (recorder.current?.state !== "paused") return;
    recorder.current.resume();
    stretchStart.current = Date.now();
    setPaused(false);
  };

  const current = sites.find((s) => s.code === site);
  const time = (iso: string) => new Date(iso).toLocaleTimeString("en-GB", { timeZone, hour: "2-digit", minute: "2-digit" });
  const dayOf = (iso: string) => new Date(iso).toLocaleDateString("en-CA", { timeZone });
  const dayLabel = (iso: string) => {
    const d = dayOf(iso);
    const now = Date.now();
    if (d === dayOf(new Date(now).toISOString())) return "Today";
    if (d === dayOf(new Date(now - 86_400_000).toISOString())) return "Yesterday";
    return new Date(iso).toLocaleDateString("en-GB", { timeZone, weekday: "short", day: "numeric", month: "short", year: "numeric" });
  };

  return (
    <div className="bg-card flex h-[calc(100dvh-12rem)] min-h-[28rem] overflow-hidden rounded-xl border shadow-sm">
      {sites.length > 1 && (
        <nav aria-label="Plants" className="bg-muted/20 flex w-48 shrink-0 flex-col border-r sm:w-64">
          <div className="flex items-center justify-between border-b px-4 py-3">
            <p className="flex items-center gap-2 text-sm font-semibold">
              <Factory className="text-muted-foreground size-4" /> Plants
            </p>
            <span className="bg-muted text-muted-foreground rounded-full px-2 py-0.5 text-xs tabular-nums">{sites.length}</span>
          </div>
          <div className="flex-1 overflow-y-auto p-2">
            {sites.map((s) => {
              const { name, code } = splitSite(s.name);
              const active = s.code === site;
              return (
                <Link
                  key={s.code}
                  href={`/nd/chat?site=${encodeURIComponent(s.code)}`}
                  aria-current={active ? "page" : undefined}
                  className={cn(
                    "relative mb-1 flex items-center gap-3 rounded-lg px-2.5 py-2 text-sm transition-colors",
                    active ? "bg-accent shadow-xs" : "hover:bg-accent/60",
                  )}
                >
                  {active && <span className="absolute top-2 bottom-2 left-0 w-1 rounded-full bg-emerald-500" aria-hidden />}
                  <span
                    className={cn(
                      "flex size-9 shrink-0 items-center justify-center rounded-full text-xs font-semibold text-white",
                      badgeColour(s.code),
                    )}
                    aria-hidden
                  >
                    {initials(name)}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className={cn("block truncate", active && "font-semibold")}>{name}</span>
                    {code && <span className="text-muted-foreground block truncate text-xs">Plant {code}</span>}
                  </span>
                  {!!counts[s.code] && (
                    <span
                      className="flex h-5 min-w-5 items-center justify-center rounded-full bg-emerald-500 px-1.5 text-[11px] font-semibold text-white tabular-nums"
                      title="Messages in the last 24 hours"
                    >
                      {counts[s.code]}
                    </span>
                  )}
                </Link>
              );
            })}
          </div>
        </nav>
      )}

      <section className="flex min-w-0 flex-1 flex-col" aria-label={`Chat of ${current?.name ?? "plant"}`}>
        <header className="flex items-center justify-between gap-3 border-b px-4 py-2.5">
          <div className="flex min-w-0 items-center gap-3">
            {current && (
              <span
                className={cn(
                  "flex size-10 shrink-0 items-center justify-center rounded-full text-sm font-semibold text-white",
                  badgeColour(current.code),
                )}
                aria-hidden
              >
                {initials(splitSite(current.name).name)}
              </span>
            )}
            <div className="min-w-0">
              <p className="truncate font-semibold">{current ? splitSite(current.name).name : "No plant"}</p>
              <p className="text-muted-foreground flex items-center gap-1.5 text-xs">
                <span className="size-1.5 rounded-full bg-emerald-500" aria-hidden />
                Gate staff, Core9 team and ND Bot
                {current && splitSite(current.name).code && <span>· Plant {splitSite(current.name).code}</span>}
              </p>
            </div>
          </div>
          <Button asChild variant="outline" size="sm" className="shrink-0">
            <Link href="/nd/entries">
              <ClipboardList /> Vehicle entries
            </Link>
          </Button>
        </header>

        <div
          className="flex-1 overflow-y-auto px-3 py-4 sm:px-6"
          style={{
            backgroundColor: "color-mix(in oklab, var(--muted) 35%, transparent)",
            backgroundImage: "radial-gradient(color-mix(in oklab, var(--foreground) 7%, transparent) 1px, transparent 1px)",
            backgroundSize: "18px 18px",
          }}
        >
          {messages.length === 0 && (
            <div className="flex h-full flex-col items-center justify-center gap-3 text-center">
              <span className="flex size-14 items-center justify-center rounded-full bg-emerald-500/15 text-emerald-600 dark:text-emerald-400">
                <MessagesSquare className="size-7" />
              </span>
              <p className="font-medium">No messages yet</p>
              <p className="text-muted-foreground max-w-sm text-sm">
                {isGate ? 'Send a vehicle number with the Bilty photo, for example "GLTE-512 alerts".' : "Messages from the gate appear here."}
              </p>
            </div>
          )}
          {messages.map((m, i) => {
            const prev = messages[i - 1];
            const newDay = !prev || dayOf(prev.createdAt) !== dayOf(m.createdAt);
            // Messages in a row from the same sender are grouped: the name shows once and the gap is smaller.
            const grouped = !newDay && prev && prev.authorName === m.authorName && prev.mine === m.mine && prev.authorKind === m.authorKind;
            const bot = m.authorKind === "BOT";
            return (
              <div key={m.id}>
                {newDay && (
                  <div className="my-3 flex justify-center">
                    <span className="bg-background/90 text-muted-foreground rounded-full border px-3 py-1 text-xs font-medium shadow-xs">
                      {dayLabel(m.createdAt)}
                    </span>
                  </div>
                )}
                <div className={cn("flex items-end gap-2", m.mine ? "justify-end" : "justify-start", grouped ? "mt-1" : "mt-3")}>
                  {!m.mine && (
                    <span
                      className={cn(
                        "flex size-7 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold",
                        grouped && "invisible",
                        bot ? "bg-sky-600 text-white" : "bg-muted text-foreground",
                      )}
                      aria-hidden
                    >
                      {bot ? <Bot className="size-4" /> : initials(m.authorName)}
                    </span>
                  )}
                  <div
                    className={cn(
                      "max-w-[85%] rounded-2xl px-3 py-2 text-sm shadow-sm sm:max-w-[65%]",
                      m.mine
                        ? "rounded-br-md bg-emerald-600 text-white dark:bg-emerald-700"
                        : bot
                          ? "rounded-bl-md border border-sky-500/30 bg-sky-50 text-sky-950 dark:bg-sky-950/70 dark:text-sky-50"
                          : "bg-background rounded-bl-md border",
                    )}
                  >
                    {!m.mine && !grouped && (
                      <p className={cn("mb-0.5 flex items-center gap-1 text-xs font-semibold", bot ? "text-sky-700 dark:text-sky-300" : "text-emerald-700 dark:text-emerald-400")}>
                        {m.authorName}
                        {m.authorKind === "TEAM" && <span className="text-muted-foreground font-normal">· Core9</span>}
                      </p>
                    )}
                    {m.file && <MessageFile file={m.file} />}
                    {m.body && <p className="leading-relaxed break-words whitespace-pre-wrap">{m.body}</p>}
                    <p className={cn("mt-1 flex items-center justify-end gap-2 text-[11px]", m.mine ? "text-white/75" : "opacity-60")}>
                      {m.entryId && (
                        <Link href={`/nd/entries/${m.entryId}`} className="font-medium underline underline-offset-2">
                          View test
                        </Link>
                      )}
                      {time(m.createdAt)}
                    </p>
                  </div>
                </div>
              </div>
            );
          })}
          <div ref={bottom} />
        </div>

        <footer className="bg-card space-y-2 border-t px-3 py-2.5">
          {file && (
            <div className="bg-muted flex items-center gap-2 rounded-md px-2 py-1 text-sm">
              <Paperclip className="size-4" />
              <span className="min-w-0 flex-1 truncate">{file.name}</span>
              <button type="button" aria-label="Remove the file" onClick={() => setFile(null)}>
                <X className="size-4" />
              </button>
            </div>
          )}
          {recording ? (
            <div className="bg-muted/40 flex items-center gap-2 rounded-full py-1 pr-1 pl-4">
              <span className={`size-2.5 shrink-0 rounded-full bg-red-600 ${paused ? "opacity-40" : "animate-pulse"}`} aria-hidden />
              <span className="w-10 shrink-0 text-sm tabular-nums">
                {Math.floor(elapsed / 60)}:{String(elapsed % 60).padStart(2, "0")}
              </span>
              {paused ? (
                <span className="text-muted-foreground flex-1 text-sm">Paused. Tap the mic to carry on, or Send.</span>
              ) : (
                <LiveWave stream={recording.stream} />
              )}
              <Button type="button" variant="outline" size="icon" aria-label="Cancel the voice note" onClick={() => stopRecording("discard")}>
                <Trash2 />
              </Button>
              {paused ? (
                <Button type="button" variant="outline" size="icon" aria-label="Carry on recording" onClick={resumeRecording}>
                  <Mic />
                </Button>
              ) : (
                <Button type="button" variant="outline" size="icon" aria-label="Pause the recording" onClick={pauseRecording}>
                  <Square />
                </Button>
              )}
              <Button
                type="button"
                size="icon"
                className="size-10 shrink-0 rounded-full bg-emerald-600 text-white hover:bg-emerald-700"
                aria-label="Send the voice note"
                onClick={() => stopRecording("send")}
              >
                <Send />
              </Button>
            </div>
          ) : (
            <div className="flex items-end gap-2">
              <input
                ref={fileInput}
                type="file"
                className="hidden"
                accept="image/*,audio/*,video/*,application/pdf"
                onChange={(e) => setFile(e.target.files?.[0] ?? null)}
              />
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="text-muted-foreground shrink-0 rounded-full"
                aria-label="Add a photo or file"
                onClick={() => fileInput.current?.click()}
              >
                <Paperclip />
              </Button>
              <Textarea
                value={text}
                onChange={(e) => setText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    void submit();
                  }
                }}
                rows={1}
                maxLength={2000}
                placeholder="Type a message"
                aria-label="Message"
                className="bg-muted/40 max-h-32 min-h-10 flex-1 resize-none rounded-3xl border-transparent px-4 py-2.5 shadow-none focus-visible:border-emerald-500/50"
                disabled={!site}
              />
              {text.trim() || file ? (
                <Button
                  type="button"
                  size="icon"
                  className="size-10 shrink-0 rounded-full bg-emerald-600 text-white hover:bg-emerald-700"
                  aria-label="Send"
                  onClick={() => void submit()}
                  disabled={sending}
                >
                  {sending ? <Loader2 className="animate-spin" /> : <Send />}
                </Button>
              ) : (
                <Button
                  type="button"
                  size="icon"
                  className="size-10 shrink-0 rounded-full bg-emerald-600 text-white hover:bg-emerald-700"
                  aria-label="Record a voice note"
                  onClick={() => void startRecording()}
                  disabled={sending || !site}
                >
                  {sending ? <Loader2 className="animate-spin" /> : <Mic />}
                </Button>
              )}
            </div>
          )}
        </footer>
      </section>
    </div>
  );
}

function MessageFile({ file }: { file: NonNullable<NdMessageDto["file"]> }) {
  if (file.kind === "PHOTO")
    return (
      <a href={fileUrl(file.id)} target="_blank" rel="noreferrer" className="mb-1 block">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={fileUrl(file.id, true)} alt={file.fileName} className="max-h-60 rounded-md object-contain" />
      </a>
    );
  if (file.kind === "AUDIO") return <VoiceNote src={fileUrl(file.id)} />;
  if (file.kind === "VIDEO") return <video controls preload="metadata" src={fileUrl(file.id)} className="mb-1 max-h-60 rounded-md" />;
  return (
    <a href={fileUrl(file.id)} target="_blank" rel="noreferrer" className="mb-1 inline-flex items-center gap-1 underline">
      <FileText className="size-4" /> {file.fileName}
    </a>
  );
}

const BARS = 48;

/**
 * The moving bars while a voice note records (like WhatsApp): the microphone's loudness is measured about 12 times a
 * second, and each new bar comes in on the right while the older ones move left.
 */
function LiveWave({ stream }: { stream: MediaStream }) {
  const [levels, setLevels] = useState<number[]>(() => Array(BARS).fill(0));
  useEffect(() => {
    const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return;
    const ctx = new Ctx();
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 512;
    ctx.createMediaStreamSource(stream).connect(analyser);
    const data = new Uint8Array(analyser.fftSize);
    const t = setInterval(() => {
      analyser.getByteTimeDomainData(data);
      let sum = 0;
      for (const v of data) sum += ((v - 128) / 128) ** 2;
      // Loudness 0..1 (speech is quiet in raw numbers, so it is scaled up).
      const level = Math.min(1, Math.sqrt(sum / data.length) * 4);
      setLevels((cur) => [...cur.slice(1), level]);
    }, 80);
    return () => {
      clearInterval(t);
      void ctx.close();
    };
  }, [stream]);
  return (
    <div className="flex h-8 min-w-0 flex-1 items-center gap-[2px] overflow-hidden" aria-label="Recording level" role="img">
      {levels.map((l, i) => (
        <span
          key={i}
          className={cn("w-[3px] shrink-0 rounded-full", l > 0.02 ? "bg-foreground/80" : "bg-muted-foreground/40")}
          style={{ height: `${Math.max(3, Math.round(l * 28))}px` }}
        />
      ))}
    </div>
  );
}

const NOTE_BARS = 40;
const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

/** The loudness of each part of a recording (0..1), for its waveform. Null when the browser cannot read the format. */
async function peaksOf(data: ArrayBuffer): Promise<{ peaks: number[]; duration: number } | null> {
  const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctx) return null;
  const ctx = new Ctx();
  try {
    const buf = await ctx.decodeAudioData(data);
    const ch = buf.getChannelData(0);
    const size = Math.max(1, Math.floor(ch.length / NOTE_BARS));
    const raw = Array.from({ length: NOTE_BARS }, (_, i) => {
      let sum = 0;
      for (let j = i * size; j < Math.min(ch.length, (i + 1) * size); j++) sum += ch[j] * ch[j];
      return Math.sqrt(sum / size);
    });
    const max = Math.max(...raw, 0.0001);
    return { peaks: raw.map((v) => v / max), duration: buf.duration };
  } catch {
    return null;
  } finally {
    void ctx.close();
  }
}

/**
 * A voice note like WhatsApp's: play / pause, the waveform of the recording (the played part darker), and the time.
 * Tap the waveform to jump to that point.
 */
function VoiceNote({ src }: { src: string }) {
  const audio = useRef<HTMLAudioElement>(null);
  const [url, setUrl] = useState<string | null>(null);
  const [peaks, setPeaks] = useState<number[] | null>(null);
  const [duration, setDuration] = useState(0);
  const [current, setCurrent] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let objectUrl: string | null = null;
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(src);
        if (!res.ok) throw new Error("download");
        const blob = await res.blob();
        if (cancelled) return;
        objectUrl = URL.createObjectURL(blob);
        setUrl(objectUrl);
        const read = await peaksOf(await blob.arrayBuffer());
        if (cancelled) return;
        // A format the browser cannot read still plays; it just shows even bars.
        setPeaks(read?.peaks ?? Array(NOTE_BARS).fill(0.35));
        if (read) setDuration(read.duration);
      } catch {
        if (!cancelled) setFailed(true);
      }
    })();
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [src]);

  if (failed)
    return (
      <a href={src} target="_blank" rel="noreferrer" className="mb-1 inline-flex items-center gap-1 underline">
        <FileText className="size-4" /> Voice note
      </a>
    );

  const progress = duration > 0 ? Math.min(1, current / duration) : 0;
  const toggle = () => {
    const a = audio.current;
    if (!a) return;
    if (a.paused) void a.play();
    else a.pause();
  };
  const seek = (e: React.MouseEvent<HTMLDivElement>) => {
    const a = audio.current;
    if (!a || !duration) return;
    const box = e.currentTarget.getBoundingClientRect();
    a.currentTime = Math.max(0, Math.min(1, (e.clientX - box.left) / box.width)) * duration;
    setCurrent(a.currentTime);
  };

  return (
    <div className="mb-1 flex w-64 max-w-full items-center gap-2">
      <button
        type="button"
        onClick={toggle}
        disabled={!url}
        aria-label={playing ? "Pause the voice note" : "Play the voice note"}
        className="bg-foreground/10 hover:bg-foreground/20 flex size-9 shrink-0 items-center justify-center rounded-full disabled:opacity-50"
      >
        {!url ? <Loader2 className="size-4 animate-spin" /> : playing ? <Pause className="size-4" /> : <Play className="size-4" />}
      </button>
      <div className="min-w-0 flex-1">
        <div
          className="flex h-8 cursor-pointer items-center gap-[2px]"
          onClick={seek}
          role="slider"
          aria-label="Voice note position"
          aria-valuemin={0}
          aria-valuemax={Math.round(duration)}
          aria-valuenow={Math.round(current)}
          tabIndex={0}
          onKeyDown={(e) => {
            const a = audio.current;
            if (!a || !duration) return;
            if (e.key === "ArrowRight") a.currentTime = Math.min(duration, a.currentTime + 2);
            if (e.key === "ArrowLeft") a.currentTime = Math.max(0, a.currentTime - 2);
          }}
        >
          {(peaks ?? Array(NOTE_BARS).fill(0.15)).map((p, i) => (
            <span
              key={i}
              className={cn("w-[3px] shrink-0 rounded-full", (i + 0.5) / NOTE_BARS <= progress ? "bg-foreground/85" : "bg-foreground/30")}
              style={{ height: `${Math.max(3, Math.round(p * 26))}px` }}
            />
          ))}
        </div>
        <p className="text-[11px] tabular-nums opacity-70">{clock(playing || current > 0 ? current : duration)}</p>
      </div>
      {url && (
        <audio
          ref={audio}
          src={url}
          preload="auto"
          onPlay={() => setPlaying(true)}
          onPause={() => setPlaying(false)}
          onEnded={() => {
            setPlaying(false);
            setCurrent(0);
          }}
          onTimeUpdate={(e) => setCurrent(e.currentTarget.currentTime)}
          onLoadedMetadata={(e) => {
            // Browser recordings often report no length until played; the decoded length is used then.
            const d = e.currentTarget.duration;
            if (Number.isFinite(d) && d > 0) setDuration((cur) => cur || d);
          }}
        />
      )}
    </div>
  );
}

