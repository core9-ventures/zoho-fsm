"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Ban,
  Bot,
  Check,
  CheckCheck,
  ChevronDown,
  ChevronUp,
  ClipboardList,
  Copy,
  Download,
  Factory,
  FileText,
  ImageUp,
  Info,
  Loader2,
  MessagesSquare,
  Mic,
  Paperclip,
  Pause,
  Play,
  Reply,
  Search,
  Send,
  Square,
  Trash2,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { ND_DELETE_MINUTES, type NdMessageDto, type NdMessageInfo, type NdMessageState } from "@/modules/nd/nd.schema";
import type { NdSite } from "@/modules/nd/nd.source";

const POLL_MS = 4000;
/** While the bot is testing, the chat looks again sooner so its answer shows quickly. */
const BUSY_POLL_MS = 1500;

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

/** What a reply shows of the message it answers: its text, or the kind of file. */
function snippet(m: { body: string; fileKind?: string | null; file?: { kind: string } | null; deleted?: boolean }) {
  if (m.deleted && !m.body) return "This message was deleted";
  const kind = m.fileKind ?? m.file?.kind ?? null;
  const text = m.body.split("\n")[0];
  if (text) return text;
  return kind === "PHOTO" ? "📷 Photo" : kind === "AUDIO" ? "🎤 Voice note" : kind === "VIDEO" ? "🎥 Video" : kind ? "📄 File" : "";
}

/** The best recording format this browser supports (Chrome/Android: webm, Safari/iOS: mp4). */
/** What can be sent in the chat: photos, videos, voice notes and PDFs (the same as the file picker). */
const SENDABLE = /^(image|video|audio)\/|^application\/pdf$/;
const SENDABLE_ACCEPT = "image/*,audio/*,video/*,application/pdf";

function sizeText(bytes: number) {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function recorderType() {
  if (typeof MediaRecorder === "undefined") return "";
  return ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg"].find((t) => MediaRecorder.isTypeSupported(t)) ?? "";
}

/**
 * WhatsApp-style chat of one plant. New messages arrive by asking the server every few seconds. Text, a photo or
 * document, and voice notes recorded with the microphone are kept exactly as sent.
 */

/** `text` with every match of `query` marked (case ignored). */
function Highlight({ text, query }: { text: string; query: string }) {
  const q = query.trim();
  if (!q) return <>{text}</>;
  const parts = text.split(new RegExp(`(${q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")})`, "gi"));
  return (
    <>
      {parts.map((part, i) =>
        i % 2 ? (
          <mark key={i} className="rounded-sm bg-amber-300 px-0.5 text-black">
            {part}
          </mark>
        ) : (
          part
        ),
      )}
    </>
  );
}

/**
 * A bot message laid out for reading: the first line is the heading (green when OK, red otherwise), "✖ …" lines are
 * the failed checks, "Fix: …" lines say what to do, and an empty line starts a new block.
 */
function BotText({ body }: { body: string }) {
  const lines = body.split("\n");
  const ok = /✔/.test(lines[0] ?? "");
  const blocks: string[][] = [[]];
  for (const line of lines.slice(1)) {
    if (line.trim() === "") blocks.push([]);
    else blocks[blocks.length - 1].push(line);
  }
  return (
    <div className="space-y-2 leading-relaxed break-words">
      <p className={cn("font-semibold", ok ? "text-emerald-700 dark:text-emerald-400" : "text-red-700 dark:text-red-400")}>{lines[0]}</p>
      {blocks
        .filter((b) => b.length)
        .map((block, i) => {
          const failed = block[0].startsWith("✖ ");
          return (
            <div key={i} className={cn(failed && "rounded-lg border border-red-500/25 bg-red-500/5 px-2.5 py-1.5")}>
              {block.map((line, j) =>
                failed && j === 0 ? (
                  <p key={j} className="flex gap-1.5 font-medium">
                    <span className="text-red-600 dark:text-red-400">✖</span>
                    {line.slice(2)}
                  </p>
                ) : line.startsWith("Fix: ") ? (
                  <p key={j} className="mt-0.5">
                    <span className="font-semibold">Fix: </span>
                    {line.slice(5)}
                  </p>
                ) : (
                  <p key={j} className={cn(failed && "text-xs opacity-80")}>
                    {line}
                  </p>
                ),
              )}
            </div>
          );
        })}
    </div>
  );
}

export function NdChat({
  sites,
  site,
  initial,
  counts,
  timeZone,
  isGate,
  isAdmin,
}: {
  sites: NdSite[];
  site: string;
  initial: NdMessageDto[];
  counts: Record<string, number>;
  timeZone: string;
  isGate: boolean;
  isAdmin: boolean;
}) {
  const [messages, setMessages] = useState<NdMessageDto[]>(initial);
  const [text, setText] = useState("");
  const [file, setFile] = useState<File | null>(null);
  /** What the bot is busy with in this chat ("Testing JZ-8115"), shown as an animated bubble; null when idle. */
  const [botBusy, setBotBusy] = useState<string | null>(null);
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
  /** A file dragged over the chat (the drop area shows); a counter because dragenter/dragleave fire per child. */
  const [dragging, setDragging] = useState(false);
  const dragDepth = useRef(0);
  const last = useRef<string | undefined>(initial.at(-1)?.createdAt);
  /** The message being answered (shown above the box), the one whose menu is open, Info, and Delete. */
  const [replyTo, setReplyTo] = useState<NdMessageDto | null>(null);
  const [menuFor, setMenuFor] = useState<string | null>(null);
  const [infoFor, setInfoFor] = useState<NdMessageDto | null>(null);
  const [deleting, setDeleting] = useState<NdMessageDto | null>(null);
  /** A message flashes when you jump to it from a reply. */
  const [flash, setFlash] = useState<string | null>(null);
  /** Search in the chat: the words, and which match is shown (0 = newest). */
  const [searching, setSearching] = useState(false);
  const [query, setQuery] = useState("");
  const [hit, setHit] = useState(0);
  const searchBox = useRef<HTMLInputElement>(null);
  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    return messages
      .filter((m) => !m.deleted && (m.body.toLowerCase().includes(q) || (m.file?.fileName ?? "").toLowerCase().includes(q)))
      .map((m) => m.id)
      .reverse();
  }, [messages, query]);
  const hitId = matches[Math.min(hit, matches.length - 1)] ?? null;
  const textBox = useRef<HTMLTextAreaElement>(null);
  const press = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** Messages already reported as read from this screen. */
  const seen = useRef(new Set<string>());
  const latest = useRef(messages);

  const add = useCallback((more: NdMessageDto[]) => {
    if (!more.length) return;
    setMessages((cur) => {
      const seen = new Set(cur.map((m) => m.id));
      const next = [...cur, ...more.filter((m) => !seen.has(m.id))];
      last.current = next.at(-1)?.createdAt;
      return next;
    });
  }, []);

  /** Deleted since, and how many have read: for messages already on screen. */
  const applyState = useCallback(
    (state: NdMessageState[]) => {
      const by = new Map(state.map((s) => [s.id, s]));
      setMessages((cur) => {
        let changed = false;
        const next = cur.map((m) => {
          const s = by.get(m.id);
          if (!s || (s.readCount === m.readCount && s.deleted === m.deleted)) return m;
          changed = true;
          const hide = s.deleted && !isAdmin;
          return {
            ...m,
            readCount: s.readCount,
            deleted: s.deleted,
            deletedByName: s.deletedByName,
            ...(hide ? { body: "", file: null, replyTo: null } : {}),
          };
        });
        return changed ? next : cur;
      });
    },
    [isAdmin],
  );

  const poll = useCallback(async () => {
    if (!site) return;
    const qs = new URLSearchParams({ site, ...(last.current ? { after: last.current } : {}) });
    try {
      const res = await fetch(`/api/v1/nd/messages?${qs}`, { cache: "no-store" });
      const json = (await res.json()) as {
        success?: boolean;
        data?: { messages: NdMessageDto[]; state: NdMessageState[]; bot?: { label: string } | null };
      };
      if (res.ok && json.success && json.data) {
        add(json.data.messages);
        applyState(json.data.state);
        setBotBusy(json.data.bot?.label ?? null);
      }
    } catch {
      // Offline for a moment: the next poll tries again.
    }
  }, [site, add, applyState]);

  /** Tells the server which messages from others are now on screen (Info and the blue ticks). */
  const markSeen = useCallback(async () => {
    if (!site || document.visibilityState !== "visible") return;
    const ids = latest.current
      .filter((m) => !m.mine && !m.deleted && !seen.current.has(m.id))
      .map((m) => m.id)
      .slice(-200);
    if (!ids.length) return;
    ids.forEach((id) => seen.current.add(id));
    try {
      const res = await fetch("/api/v1/nd/messages/read", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ site, ids }),
      });
      if (!res.ok) throw new Error();
    } catch {
      ids.forEach((id) => seen.current.delete(id));
    }
  }, [site]);

  useEffect(() => {
    latest.current = messages;
    void markSeen();
  }, [messages, markSeen]);

  useEffect(() => {
    const onShow = () => void markSeen();
    document.addEventListener("visibilitychange", onShow);
    return () => document.removeEventListener("visibilitychange", onShow);
  }, [markSeen]);

  useEffect(() => {
    const t = setInterval(() => {
      if (document.visibilityState === "visible") void poll();
    }, botBusy ? BUSY_POLL_MS : POLL_MS);
    return () => clearInterval(t);
  }, [poll, botBusy]);

  useEffect(() => {
    bottom.current?.scrollIntoView({ block: "end" });
  }, [messages.length, botBusy]);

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
      if (replyTo) form.set("replyToId", replyTo.id);
      if (attachment) form.set("file", attachment);
      const res = await fetch("/api/v1/nd/messages", { method: "POST", body: form });
      const json = (await res.json().catch(() => ({}))) as { success?: boolean; message?: string };
      if (!res.ok || !json.success) {
        toast.error(json.message ?? "The message was not sent.");
        return false;
      }
      setReplyTo(null);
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
      closePreview();
    }
  }

  /** A file chosen, dropped or pasted: shown large with a caption box before it is sent (like WhatsApp). */
  function pick(f: File | null | undefined) {
    if (!f) return;
    if (!SENDABLE.test(f.type)) {
      toast.error("Send a photo, video, voice note or PDF.");
      return;
    }
    if (!site) return;
    setFile(f);
  }

  function closePreview() {
    setFile(null);
    if (fileInput.current) fileInput.current.value = "";
  }

  const hasFiles = (e: React.DragEvent) => Array.from(e.dataTransfer.types).includes("Files");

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

  /** Your own message within the time limit, or any person's message for Admin. Bot messages stay. */
  const canDelete = (m: NdMessageDto) =>
    !m.deleted &&
    m.authorKind !== "BOT" &&
    (isAdmin || (m.mine && Date.now() - new Date(m.createdAt).getTime() < ND_DELETE_MINUTES * 60_000));
  /** The office sees Info on every message, gate staff on their own. */
  const canInfo = (m: NdMessageDto) => !isGate || m.mine;
  /** Ticks on your own messages, and for the office on the bot's (did the gate read the result?). */
  const showTicks = (m: NdMessageDto) => !m.deleted && (m.mine || (!isGate && m.authorKind === "BOT"));

  function startReply(m: NdMessageDto) {
    setReplyTo(m);
    setTimeout(() => textBox.current?.focus(), 0);
  }

  async function copyText(m: NdMessageDto) {
    try {
      await navigator.clipboard.writeText(m.body);
      toast.success("Copied.");
    } catch {
      toast.error("Could not copy. Select the text and copy it instead.");
    }
  }

  // Shows the match being looked at (newest first).
  useEffect(() => {
    if (hitId) document.getElementById(`msg-${hitId}`)?.scrollIntoView({ block: "center", behavior: "smooth" });
  }, [hitId]);

  function closeSearch() {
    setSearching(false);
    setQuery("");
    setHit(0);
  }

  function jumpTo(id: string) {
    const el = document.getElementById(`msg-${id}`);
    if (!el) {
      toast.info("That message is older than the ones shown here.");
      return;
    }
    el.scrollIntoView({ block: "center", behavior: "smooth" });
    setFlash(id);
    setTimeout(() => setFlash((f) => (f === id ? null : f)), 1600);
  }

  async function deleteMessage(m: NdMessageDto) {
    const res = await fetch(`/api/v1/nd/messages/${m.id}`, { method: "DELETE" }).catch(() => null);
    const json = (await res?.json().catch(() => ({}))) as { success?: boolean; message?: string } | undefined;
    if (!res?.ok || !json?.success) {
      toast.error(json?.message ?? "The message was not deleted.");
      return false;
    }
    if (replyTo?.id === m.id) setReplyTo(null);
    toast.success("Message deleted.");
    await poll();
  }

  /** Long press on a phone opens the menu (like WhatsApp). */
  const pressStart = (id: string) => {
    if (press.current) clearTimeout(press.current);
    press.current = setTimeout(() => setMenuFor(id), 500);
  };
  const pressEnd = () => {
    if (press.current) clearTimeout(press.current);
    press.current = null;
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
    <div className="bg-card flex min-h-0 flex-1 overflow-hidden">
      {sites.length > 1 && (
        <nav aria-label="Plants" className="bg-muted/20 flex w-48 shrink-0 flex-col border-r sm:w-64">
          <div className="flex items-center justify-between border-b px-4 py-3">
            <p className="flex items-center gap-2 text-sm font-semibold">
              <Factory className="text-muted-foreground size-4" /> Plants
              <span
                title={`ND technicians, the Core9 team and the bot. Send a vehicle number (for example "GLTE-512 alerts") with the Bilty photo, or a screenshot of the iVehicle main screen, to start a test, and "check again" or "dobara" after a fix.`}
                className="text-muted-foreground cursor-help"
              >
                <Info className="size-3.5" aria-label="How this chat works" />
              </span>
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
                      className="flex h-5 min-w-5 items-center justify-center rounded-full bg-emerald-500 px-1.5 text-xs font-semibold text-white tabular-nums"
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

      <section
        className="relative flex min-w-0 flex-1 flex-col"
        aria-label={`Chat of ${current?.name ?? "plant"}`}
        onDragEnter={(e) => {
          if (!hasFiles(e) || !site) return;
          e.preventDefault();
          dragDepth.current += 1;
          setDragging(true);
        }}
        onDragOver={(e) => {
          if (!hasFiles(e) || !site) return;
          e.preventDefault();
          e.dataTransfer.dropEffect = "copy";
        }}
        onDragLeave={(e) => {
          if (!hasFiles(e)) return;
          dragDepth.current = Math.max(0, dragDepth.current - 1);
          if (dragDepth.current === 0) setDragging(false);
        }}
        onDrop={(e) => {
          if (!hasFiles(e)) return;
          e.preventDefault();
          dragDepth.current = 0;
          setDragging(false);
          pick(e.dataTransfer.files[0]);
        }}
      >
        {dragging && (
          <div className="pointer-events-none absolute inset-2 z-30 flex flex-col items-center justify-center gap-3 rounded-xl border-2 border-dashed border-emerald-500 bg-emerald-500/10 backdrop-blur-sm">
            <span className="flex size-16 items-center justify-center rounded-full bg-emerald-600 text-white shadow-lg">
              <ImageUp className="size-8" />
            </span>
            <p className="text-lg font-semibold">Drop the photo here</p>
            <p className="text-muted-foreground text-sm">Photos, videos, voice notes and PDFs</p>
          </div>
        )}
        {file && (
          <FilePreview
            file={file}
            caption={text}
            onCaption={setText}
            onClose={closePreview}
            onSend={() => void submit()}
            onChange={() => fileInput.current?.click()}
            sending={sending}
            replyTo={replyTo ? `Replying to ${replyTo.mine ? "yourself" : replyTo.authorName}: ${snippet(replyTo)}` : null}
          />
        )}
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
              <p className="text-muted-foreground flex items-center gap-1.5 text-xs whitespace-nowrap">
                <span className="size-1.5 shrink-0 rounded-full bg-emerald-500" aria-hidden />
                <span className="hidden truncate sm:inline">ND technicians, Core9 team and ND Bot</span>
                {current && splitSite(current.name).code && (
                  <span>
                    <span className="hidden sm:inline">· </span>Plant {splitSite(current.name).code}
                  </span>
                )}
              </p>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <Button
              variant={searching ? "secondary" : "ghost"}
              size="icon"
              aria-label="Search in the chat"
              title="Search in the chat"
              onClick={() => {
                if (searching) closeSearch();
                else {
                  setSearching(true);
                  setTimeout(() => searchBox.current?.focus(), 0);
                }
              }}
            >
              <Search />
            </Button>
            <Button asChild variant="outline" size="sm">
              <Link href="/nd/entries">
                <ClipboardList /> <span className="hidden sm:inline">Pre-trip</span> <span className="capitalize sm:normal-case">inspection</span>
              </Link>
            </Button>
          </div>
        </header>
        {searching && (
          <div className="bg-card flex items-center gap-2 border-b px-4 py-2 focus-within:shadow-[inset_0_-2px_0_var(--ring)]">
            <Search className="text-muted-foreground size-4 shrink-0" />
            <input
              ref={searchBox}
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setHit(0);
              }}
              onKeyDown={(e) => {
                if (e.key === "Escape") closeSearch();
                if (e.key === "Enter" && matches.length) {
                  e.preventDefault();
                  // Enter: older match; Shift+Enter: newer.
                  setHit((h) => (e.shiftKey ? (h - 1 + matches.length) % matches.length : (h + 1) % matches.length));
                }
              }}
              placeholder="Search messages (vehicle number, word, file name)"
              aria-label="Search messages"
              className="placeholder:text-muted-foreground min-w-0 flex-1 bg-transparent text-sm outline-none"
            />
            {query.trim() && (
              <span className="text-muted-foreground shrink-0 text-xs tabular-nums">
                {matches.length ? `${Math.min(hit, matches.length - 1) + 1} of ${matches.length}` : "No match"}
              </span>
            )}
            <Button
              variant="ghost"
              size="icon"
              className="size-7"
              aria-label="Older match"
              disabled={!matches.length}
              onClick={() => setHit((h) => (h + 1) % matches.length)}
            >
              <ChevronUp />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              className="size-7"
              aria-label="Newer match"
              disabled={!matches.length}
              onClick={() => setHit((h) => (h - 1 + matches.length) % matches.length)}
            >
              <ChevronDown />
            </Button>
            <Button variant="ghost" size="icon" className="size-7" aria-label="Close the search" onClick={closeSearch}>
              <X />
            </Button>
          </div>
        )}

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
                {isGate ? 'Send a vehicle number with the Bilty photo, for example "GLTE-512 alerts".' : "Messages from the ND technicians appear here."}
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
                <div
                  id={`msg-${m.id}`}
                  className={cn(
                    "flex items-end gap-2 rounded-xl transition-colors duration-500",
                    m.mine ? "justify-end" : "justify-start",
                    grouped ? "mt-1" : "mt-3",
                    flash === m.id && "bg-emerald-500/15",
                    hitId === m.id && "bg-amber-400/20",
                  )}
                >
                  {!m.mine && (
                    <span
                      className={cn(
                        "flex size-7 shrink-0 items-center justify-center rounded-full text-xs font-semibold",
                        grouped && "invisible",
                        bot ? "bg-sky-600 text-white" : "bg-muted text-foreground",
                      )}
                      aria-hidden
                    >
                      {bot ? <Bot className="size-4" /> : initials(m.authorName)}
                    </span>
                  )}
                  <div
                    onContextMenu={(e) => {
                      e.preventDefault();
                      setMenuFor(m.id);
                    }}
                    onTouchStart={() => pressStart(m.id)}
                    onTouchEnd={pressEnd}
                    onTouchMove={pressEnd}
                    className={cn(
                      "group relative max-w-[85%] rounded-2xl px-3 py-2 text-sm shadow-sm select-text sm:max-w-[65%]",
                      m.deleted && !isAdmin && "opacity-80",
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
                    {(!m.deleted || isAdmin) && (
                      <MessageMenu
                        m={m}
                        open={menuFor === m.id}
                        onOpenChange={(o) => setMenuFor(o ? m.id : null)}
                        onReply={!m.deleted ? () => startReply(m) : undefined}
                        onCopy={m.body ? () => void copyText(m) : undefined}
                        onInfo={canInfo(m) ? () => setInfoFor(m) : undefined}
                        onDelete={canDelete(m) ? () => setDeleting(m) : undefined}
                      />
                    )}
                    {m.deleted && (
                      <p className={cn("flex items-center gap-1.5 italic", m.mine ? "text-white/85" : "text-muted-foreground")}>
                        <Ban className="size-3.5 shrink-0" />
                        {m.mine && !isAdmin ? "You deleted this message" : "This message was deleted"}
                        {isAdmin && m.deletedByName && <span className="not-italic">· by {m.deletedByName}</span>}
                      </p>
                    )}
                    {m.replyTo && (
                      <button
                        type="button"
                        onClick={() => jumpTo(m.replyTo!.id)}
                        className={cn(
                          "mb-1.5 flex w-full items-stretch gap-2 overflow-hidden rounded-lg border-l-4 text-left text-xs",
                          m.mine ? "border-white/70 bg-black/15" : "border-emerald-500 bg-black/5 dark:bg-white/10",
                        )}
                      >
                        <span className="min-w-0 flex-1 px-2 py-1">
                          <span className={cn("block font-semibold", m.mine ? "text-white" : "text-emerald-700 dark:text-emerald-400")}>
                            {m.replyTo.authorName}
                          </span>
                          <span className={cn("line-clamp-2 break-words", m.replyTo.deleted && "italic")}>{snippet(m.replyTo)}</span>
                        </span>
                        {m.replyTo.fileKind === "PHOTO" && m.replyTo.fileId && (
                          // eslint-disable-next-line @next/next/no-img-element -- a small thumbnail of the quoted photo
                          <img src={fileUrl(m.replyTo.fileId, true)} alt="" className="size-12 shrink-0 object-cover" />
                        )}
                      </button>
                    )}
                    <div className={cn(m.deleted && isAdmin && "mt-1 opacity-60")}>
                      {m.file && <MessageFile file={m.file} />}
                      {m.body &&
                        (bot && m.body.includes("\n") ? (
                          <BotText body={m.body} />
                        ) : (
                          <p className="leading-relaxed break-words whitespace-pre-wrap">
                            {searching ? <Highlight text={m.body} query={query} /> : m.body}
                          </p>
                        ))}
                    </div>
                    <p className={cn("mt-1 flex items-center justify-end gap-2 text-xs", m.mine ? "text-white/75" : "opacity-60")}>
                      {m.entryId && !m.deleted && (
                        <Link href={`/nd/entries/${m.entryId}`} className="font-medium underline underline-offset-2">
                          View test
                        </Link>
                      )}
                      {time(m.createdAt)}
                      {showTicks(m) &&
                        (m.readCount > 0 ? (
                          <CheckCheck
                            className={cn("size-4", m.mine ? "text-sky-200" : "text-sky-600 dark:text-sky-400")}
                            aria-label={`Read by ${m.readCount}`}
                          />
                        ) : (
                          <Check className="size-4" aria-label="Sent, not read yet" />
                        ))}
                    </p>
                  </div>
                </div>
              </div>
            );
          })}
          {botBusy && <BotWorking label={botBusy} />}
          <div ref={bottom} />
        </div>

        <footer className="bg-card space-y-2 border-t px-3 py-2.5">
          {replyTo && (
            <div className="bg-muted/60 flex items-center gap-2 rounded-lg border-l-4 border-emerald-500 px-3 py-1.5 text-sm">
              <Reply className="text-muted-foreground size-4 shrink-0" />
              <div className="min-w-0 flex-1">
                <p className="text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                  Replying to {replyTo.mine ? "yourself" : replyTo.authorName}
                </p>
                <p className="text-muted-foreground truncate text-xs">{snippet(replyTo)}</p>
              </div>
              {replyTo.file?.kind === "PHOTO" && (
                // eslint-disable-next-line @next/next/no-img-element -- a small thumbnail of the photo being answered
                <img src={fileUrl(replyTo.file.id, true)} alt="" className="size-10 shrink-0 rounded object-cover" />
              )}
              <button type="button" aria-label="Cancel the reply" onClick={() => setReplyTo(null)}>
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
                accept={SENDABLE_ACCEPT}
                onChange={(e) => pick(e.target.files?.[0])}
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
                ref={textBox}
                value={text}
                onChange={(e) => setText(e.target.value)}
                onPaste={(e) => {
                  // A copied photo (a screenshot, Ctrl+V) opens the preview like a chosen one.
                  const pasted = Array.from(e.clipboardData.files)[0];
                  if (pasted) {
                    e.preventDefault();
                    pick(pasted);
                  }
                }}
                onKeyDown={(e) => {
                  if (e.key === "Escape" && replyTo) setReplyTo(null);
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

      <MessageInfoDialog message={infoFor} onClose={() => setInfoFor(null)} timeZone={timeZone} />
      <ConfirmDialog
        open={!!deleting}
        onOpenChange={(o) => !o && setDeleting(null)}
        title="Delete for everyone?"
        description={
          isAdmin && deleting && !deleting.mine
            ? `${deleting.authorName}'s message will show as "This message was deleted" for everyone. Admins can still see it.`
            : 'The message will show as "This message was deleted" for everyone. Admins can still see it.'
        }
        confirmLabel="Delete for everyone"
        destructive
        onConfirm={async () => (deleting ? deleteMessage(deleting) : undefined)}
      />
    </div>
  );
}

/** The ⌄ button on a message (and right click / long press): Reply, Copy, Download, Info, Delete. */
function MessageMenu({
  m,
  open,
  onOpenChange,
  onReply,
  onCopy,
  onInfo,
  onDelete,
}: {
  m: NdMessageDto;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onReply?: () => void;
  onCopy?: () => void;
  onInfo?: () => void;
  onDelete?: () => void;
}) {
  return (
    <DropdownMenu open={open} onOpenChange={onOpenChange}>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label="Message options"
          className={cn(
            "absolute top-1 right-1 z-10 flex size-6 items-center justify-center rounded-full opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100 data-[state=open]:opacity-100",
            m.mine ? "bg-emerald-700/80 text-white" : "bg-background/90 text-muted-foreground shadow-xs",
          )}
        >
          <ChevronDown className="size-4" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align={m.mine ? "end" : "start"} className="w-44">
        {onReply && (
          <DropdownMenuItem onSelect={onReply}>
            <Reply /> Reply
          </DropdownMenuItem>
        )}
        {onCopy && (
          <DropdownMenuItem onSelect={onCopy}>
            <Copy /> Copy
          </DropdownMenuItem>
        )}
        {m.file && (
          <DropdownMenuItem asChild>
            <a href={`/api/v1/attachments/${m.file.id}`} download={m.file.fileName}>
              <Download /> Download
            </a>
          </DropdownMenuItem>
        )}
        {onInfo && (
          <DropdownMenuItem onSelect={onInfo}>
            <Info /> Info
          </DropdownMenuItem>
        )}
        {onDelete && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem variant="destructive" onSelect={onDelete}>
              <Trash2 /> Delete for everyone
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Info: when the message was sent and who read it, with the time (like WhatsApp's "Read by"). */
function MessageInfoDialog({ message, onClose, timeZone }: { message: NdMessageDto | null; onClose: () => void; timeZone: string }) {
  const [info, setInfo] = useState<NdMessageInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!message) return;
    let live = true;
    setInfo(null);
    setError(null);
    fetch(`/api/v1/nd/messages/${message.id}`, { cache: "no-store" })
      .then((r) => r.json() as Promise<{ success?: boolean; data?: NdMessageInfo; message?: string }>)
      .then((j) => {
        if (!live) return;
        if (j.success && j.data) setInfo(j.data);
        else setError(j.message ?? "Could not load the message info.");
      })
      .catch(() => live && setError("Could not reach the server."));
    return () => {
      live = false;
    };
  }, [message]);
  const when = (iso: string) =>
    new Date(iso).toLocaleString("en-GB", { timeZone, day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  return (
    <Dialog open={!!message} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Message info</DialogTitle>
          <DialogDescription className="line-clamp-2">{message ? snippet(message) || "Message" : ""}</DialogDescription>
        </DialogHeader>
        {error && <p className="text-destructive text-sm">{error}</p>}
        {!info && !error && (
          <p className="text-muted-foreground flex items-center gap-2 text-sm">
            <Loader2 className="size-4 animate-spin" /> Loading…
          </p>
        )}
        {info && (
          <div className="space-y-4 text-sm">
            <p className="text-muted-foreground">
              Sent by <span className="text-foreground font-medium">{info.authorName}</span> · {when(info.createdAt)}
            </p>
            {info.deleted && (
              <p className="text-destructive flex items-center gap-1.5">
                <Ban className="size-4" /> Deleted{info.deleted.by ? ` by ${info.deleted.by}` : ""} · {when(info.deleted.at)}
              </p>
            )}
            <div>
              <p className="mb-2 flex items-center gap-1.5 font-semibold">
                <CheckCheck className="size-4 text-sky-600" /> Read by {info.readBy.length}
              </p>
              {info.readBy.length === 0 ? (
                <p className="text-muted-foreground">Nobody has read it yet.</p>
              ) : (
                <ul className="divide-y rounded-md border">
                  {info.readBy.map((r) => (
                    <li key={r.name + r.readAt} className="flex items-center justify-between gap-3 px-3 py-2">
                      <span className="flex min-w-0 items-center gap-2">
                        <span className="bg-muted flex size-7 shrink-0 items-center justify-center rounded-full text-xs font-semibold">
                          {initials(r.name)}
                        </span>
                        <span className="truncate">{r.name}</span>
                      </span>
                      <span className="text-muted-foreground shrink-0 text-xs tabular-nums">{when(r.readAt)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

/** "ND Bot · Testing JZ-8115 • • •" with bouncing dots, while the bot reads a photo or runs a test. */
function BotWorking({ label }: { label: string }) {
  return (
    <div className="mt-3 flex items-end gap-2" role="status" aria-live="polite">
      <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-sky-600 text-white" aria-hidden>
        <Bot className="size-4 animate-pulse" />
      </span>
      <div className="rounded-2xl rounded-bl-md border border-sky-500/30 bg-sky-50 px-3 py-2 text-sm text-sky-950 shadow-sm dark:bg-sky-950/70 dark:text-sky-50">
        <p className="mb-0.5 text-xs font-semibold text-sky-700 dark:text-sky-300">ND Bot</p>
        <p className="flex items-center gap-2">
          <span>{label}</span>
          <span className="flex items-center gap-1 pt-1" aria-hidden>
            {[0, 1, 2].map((i) => (
              <span key={i} className="size-1.5 animate-bounce rounded-full bg-sky-500" style={{ animationDelay: `${i * 160}ms` }} />
            ))}
          </span>
        </p>
        <p className="text-muted-foreground mt-0.5 text-xs">Please wait, this takes a few seconds.</p>
      </div>
    </div>
  );
}

/**
 * The chosen photo (or video, voice note, PDF) shown large over the chat before it is sent, with a caption box and
 * Send, like WhatsApp. Esc closes it.
 */
function FilePreview({
  file,
  caption,
  onCaption,
  onClose,
  onSend,
  onChange,
  sending,
  replyTo,
}: {
  file: File;
  caption: string;
  onCaption: (v: string) => void;
  onClose: () => void;
  onSend: () => void;
  onChange: () => void;
  sending: boolean;
  replyTo: string | null;
}) {
  // Made and freed in the same effect: with useMemo, React's double effect run in development frees it too early.
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    const u = URL.createObjectURL(file);
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [file]);
  const kind = file.type.split("/")[0];
  return (
    <div
      className="bg-card absolute inset-0 z-20 flex flex-col"
      role="dialog"
      aria-label="Send a file"
      onKeyDown={(e) => {
        if (e.key === "Escape") onClose();
      }}
    >
      <div className="flex items-center gap-3 border-b px-3 py-2.5">
        <Button type="button" variant="ghost" size="icon" className="rounded-full" aria-label="Close the preview" onClick={onClose}>
          <X />
        </Button>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium">{file.name || "Pasted photo"}</p>
          <p className="text-muted-foreground text-xs">{sizeText(file.size)}</p>
        </div>
        <Button type="button" variant="outline" size="sm" onClick={onChange}>
          <Paperclip /> Change
        </Button>
      </div>
      <div className="bg-muted/30 flex min-h-0 flex-1 items-center justify-center p-4 sm:p-8">
        {!url ? null : kind === "image" ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={url} alt={file.name || "Photo to send"} className="max-h-full max-w-full rounded-lg object-contain shadow-lg" />
        ) : kind === "video" ? (
          <video src={url} controls className="max-h-full max-w-full rounded-lg shadow-lg" />
        ) : kind === "audio" ? (
          <audio src={url} controls className="w-full max-w-md" />
        ) : (
          <div className="bg-card flex flex-col items-center gap-3 rounded-xl border px-10 py-8 shadow-sm">
            <FileText className="text-muted-foreground size-14" />
            <p className="max-w-xs truncate font-medium">{file.name}</p>
            <p className="text-muted-foreground text-xs">PDF · {sizeText(file.size)}</p>
          </div>
        )}
      </div>
      <div className="space-y-2 border-t px-3 py-2.5">
        {replyTo && <p className="text-muted-foreground truncate border-l-4 border-emerald-500 pl-2 text-xs">{replyTo}</p>}
        <div className="mx-auto flex max-w-3xl items-end gap-2">
          <Textarea
            autoFocus
            value={caption}
            onChange={(e) => onCaption(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                onSend();
              }
            }}
            rows={1}
            maxLength={2000}
            placeholder="Add a caption"
            aria-label="Caption"
            className="bg-muted/40 max-h-32 min-h-10 flex-1 resize-none rounded-3xl border-transparent px-4 py-2.5 shadow-none focus-visible:border-emerald-500/50"
          />
          <Button
            type="button"
            size="icon"
            className="size-12 shrink-0 rounded-full bg-emerald-600 text-white shadow-md hover:bg-emerald-700"
            aria-label="Send"
            onClick={onSend}
            disabled={sending}
          >
            {sending ? <Loader2 className="animate-spin" /> : <Send />}
          </Button>
        </div>
      </div>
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
        <p className="text-xs tabular-nums opacity-70">{clock(playing || current > 0 ? current : duration)}</p>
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

