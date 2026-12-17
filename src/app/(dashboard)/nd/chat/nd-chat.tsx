"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { Bot, FileText, Loader2, Mic, Paperclip, Pause, Play, Send, Square, Trash2, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import type { NdMessageDto } from "@/modules/nd/nd.schema";
import type { NdSite } from "@/modules/nd/nd.source";

const POLL_MS = 4000;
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
  const discard = useRef(false);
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
    const t = setInterval(() => setElapsed(Math.floor((Date.now() - recording.started) / 1000)), 250);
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
      discard.current = false;
      rec.ondataavailable = (e) => e.data.size && chunks.current.push(e.data);
      rec.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        setRecording(null);
        if (discard.current || !chunks.current.length) return;
        const base = type.split(";")[0];
        const ext = base === "audio/mp4" ? "m4a" : base === "audio/ogg" ? "ogg" : "webm";
        void send("", new File(chunks.current, `voice-note.${ext}`, { type: base }));
      };
      recorder.current = rec;
      rec.start();
      setElapsed(0);
      setRecording({ started: Date.now(), stream });
    } catch {
      toast.error("Allow the microphone to record a voice note.");
    }
  }

  const stopRecording = (keep: boolean) => {
    discard.current = !keep;
    recorder.current?.stop();
  };

  const current = sites.find((s) => s.code === site);
  const when = (iso: string) =>
    new Date(iso).toLocaleString("en-GB", { timeZone, day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

  return (
    <div className="bg-card flex h-[calc(100dvh-12rem)] min-h-[28rem] overflow-hidden rounded-lg border">
      {sites.length > 1 && (
        <nav aria-label="Plants" className="bg-muted/30 w-44 shrink-0 overflow-y-auto border-r sm:w-56">
          {sites.map((s) => (
            <Link
              key={s.code}
              href={`/nd/chat?site=${encodeURIComponent(s.code)}`}
              aria-current={s.code === site ? "page" : undefined}
              className={cn(
                "hover:bg-accent flex items-center justify-between gap-2 border-b px-3 py-3 text-sm",
                s.code === site && "bg-accent font-medium",
              )}
            >
              <span className="truncate">{s.name}</span>
              {!!counts[s.code] && (
                <span className="bg-primary text-primary-foreground rounded-full px-1.5 text-xs tabular-nums" title="Messages in the last 24 hours">
                  {counts[s.code]}
                </span>
              )}
            </Link>
          ))}
        </nav>
      )}

      <section className="flex min-w-0 flex-1 flex-col" aria-label={`Chat of ${current?.name ?? "plant"}`}>
        <header className="flex items-center justify-between border-b px-4 py-2">
          <p className="font-medium">{current?.name ?? "No plant"}</p>
          <Link href="/nd/entries" className="text-muted-foreground text-xs underline">
            Vehicle entries
          </Link>
        </header>

        <div className="flex-1 space-y-2 overflow-y-auto bg-[color-mix(in_oklab,var(--muted)_40%,transparent)] px-3 py-3">
          {messages.length === 0 && (
            <p className="text-muted-foreground py-10 text-center text-sm">
              No messages yet. {isGate ? 'Send a vehicle number with the Bilty photo, for example "GLTE-512 alerts".' : "Messages from the gate appear here."}
            </p>
          )}
          {messages.map((m) => (
            <div key={m.id} className={cn("flex", m.mine ? "justify-end" : "justify-start")}>
              <div
                className={cn(
                  "max-w-[85%] rounded-lg px-3 py-2 text-sm shadow-xs sm:max-w-[70%]",
                  m.mine
                    ? "bg-emerald-100 text-emerald-950 dark:bg-emerald-900/60 dark:text-emerald-50"
                    : m.authorKind === "BOT"
                      ? "border border-sky-500/30 bg-sky-50 text-sky-950 dark:bg-sky-950/60 dark:text-sky-50"
                      : "bg-background",
                )}
              >
                {!m.mine && (
                  <p className="mb-0.5 flex items-center gap-1 text-xs font-semibold opacity-80">
                    {m.authorKind === "BOT" && <Bot className="size-3.5" />}
                    {m.authorName}
                    {m.authorKind === "TEAM" && <span className="font-normal">· Core9</span>}
                  </p>
                )}
                {m.file && <MessageFile file={m.file} />}
                {m.body && <p className="break-words whitespace-pre-wrap">{m.body}</p>}
                <p className="mt-1 flex items-center justify-end gap-2 text-[11px] opacity-60">
                  {m.entryId && (
                    <Link href={`/nd/entries/${m.entryId}`} className="underline">
                      View test
                    </Link>
                  )}
                  {when(m.createdAt)}
                </p>
              </div>
            </div>
          ))}
          <div ref={bottom} />
        </div>

        <footer className="space-y-2 border-t p-2">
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
            <div className="flex items-center gap-2">
              <span className="size-2.5 shrink-0 animate-pulse rounded-full bg-red-600" aria-hidden />
              <span className="w-10 shrink-0 text-sm tabular-nums">
                {Math.floor(elapsed / 60)}:{String(elapsed % 60).padStart(2, "0")}
              </span>
              <LiveWave stream={recording.stream} />
              <Button type="button" variant="outline" size="icon" aria-label="Cancel the voice note" onClick={() => stopRecording(false)}>
                <Trash2 />
              </Button>
              <Button type="button" size="icon" aria-label="Send the voice note" onClick={() => stopRecording(true)}>
                <Square />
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
              <Button type="button" variant="ghost" size="icon" aria-label="Add a photo or file" onClick={() => fileInput.current?.click()}>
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
                className="max-h-32 min-h-9 flex-1 resize-none"
                disabled={!site}
              />
              {text.trim() || file ? (
                <Button type="button" size="icon" aria-label="Send" onClick={() => void submit()} disabled={sending}>
                  {sending ? <Loader2 className="animate-spin" /> : <Send />}
                </Button>
              ) : (
                <Button type="button" size="icon" aria-label="Record a voice note" onClick={() => void startRecording()} disabled={sending || !site}>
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

