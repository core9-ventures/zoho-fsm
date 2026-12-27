import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  Bot,
  Camera,
  Ban,
  Check,
  CheckCheck,
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  FileText,
  Image as ImageIcon,
  Info,
  Loader2,
  Mic,
  Paperclip,
  Pause,
  Play,
  Reply,
  Search,
  Send,
  Trash2,
  X,
} from "lucide-react";
import { Link, useParams } from "react-router-dom";
import { ApiError, attachments } from "../../api";
import { ND_DELETE_MINUTES, ndApi, type NdMessageDto, type NdMessageInfo, type NdMessageState } from "../../api/nd";
import { AuthImage } from "../../components/AuthImage";
import { useAsync } from "../../data/useAsync";
import { openFile, saveFile } from "../../lib/files";
import { shrinkPhoto } from "../../lib/photo";
import { Button, LoadError, Modal, Spinner } from "../../ui/kit";
import { useToast } from "../../ui/toast";
import { badgeColour, initials, loadNdOptions, sizeText, splitSite, whenIn } from "./ndShared";

const POLL_MS = 4000;
/** While the bot is testing, the chat looks again sooner so its answer shows quickly. */
const BUSY_POLL_MS = 1500;
/** Messages of one person within this time are drawn as one group (one name, one badge). */
const GROUP_MS = 5 * 60_000;

/** What can be sent: photos, videos, voice notes and PDFs. */
const SENDABLE = /^(image|video|audio)\/|^application\/pdf$/;

/** What a reply shows of the message it answers: its text, or the kind of file. */
function snippet(m: { body: string; fileKind?: string | null; file?: { kind: string } | null; deleted?: boolean }) {
  if (m.deleted && !m.body) return "This message was deleted";
  const kind = m.fileKind ?? m.file?.kind ?? null;
  const text = m.body.split("\n")[0];
  if (text) return text;
  return kind === "PHOTO" ? "📷 Photo" : kind === "AUDIO" ? "🎤 Voice note" : kind === "VIDEO" ? "🎥 Video" : kind ? "📄 File" : "";
}

/** The best recording format the phone supports (Android: webm). */
function recorderType() {
  if (typeof MediaRecorder === "undefined") return "";
  return ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg"].find((t) => MediaRecorder.isTypeSupported(t)) ?? "";
}

const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

/** ND chat of one plant, like WhatsApp: text, photos (camera or gallery), voice notes, videos and PDFs. */
export function NdChatRoom() {
  const { site = "" } = useParams();
  const toast = useToast();
  const { data: opts, error: optsError, reload: reloadOpts } = useAsync(() => loadNdOptions(), []);
  const timeZone = opts?.timeZone ?? "Asia/Karachi";
  const current = opts?.sites.find((s) => s.code === site);
  const { name: siteName, code: siteCode } = splitSite(current?.name ?? site);

  const [messages, setMessages] = useState<NdMessageDto[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState<ApiError | null>(null);
  const [botBusy, setBotBusy] = useState<string | null>(null);
  const [text, setText] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [sending, setSending] = useState(false);
  const [replyTo, setReplyTo] = useState<NdMessageDto | null>(null);
  const [menuFor, setMenuFor] = useState<NdMessageDto | null>(null);
  /** Where the message's menu opens: next to the message, like WhatsApp. */
  const [menuAt, setMenuAt] = useState<DOMRect | null>(null);
  const [info, setInfo] = useState<NdMessageInfo | "loading" | null>(null);
  const [deleting, setDeleting] = useState<NdMessageDto | null>(null);
  const [viewing, setViewing] = useState<{ kind: "PHOTO" | "VIDEO"; id: string } | null>(null);
  const [attachOpen, setAttachOpen] = useState(false);
  const [flash, setFlash] = useState<string | null>(null);
  /** Search in the chat: the words, and which match is shown (0 = newest). */
  const [searching, setSearching] = useState(false);
  const [query, setQuery] = useState("");
  const [hit, setHit] = useState(0);
  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    return messages
      .filter((m) => !m.deleted && (m.body.toLowerCase().includes(q) || (m.file?.fileName ?? "").toLowerCase().includes(q)))
      .map((m) => m.id)
      .reverse();
  }, [messages, query]);
  const hitId = matches[Math.min(hit, matches.length - 1)] ?? null;
  useEffect(() => {
    if (hitId) document.getElementById(`nd-msg-${hitId}`)?.scrollIntoView({ block: "center", behavior: "smooth" });
  }, [hitId]);
  const closeSearch = () => {
    setSearching(false);
    setQuery("");
    setHit(0);
  };

  const last = useRef<string | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const nearBottom = useRef(true);
  const seen = useRef(new Set<string>());
  const camera = useRef<HTMLInputElement>(null);
  const gallery = useRef<HTMLInputElement>(null);
  const document_ = useRef<HTMLInputElement>(null);
  const pressTimer = useRef<number | null>(null);

  const add = useCallback((more: NdMessageDto[]) => {
    if (!more.length) return;
    setMessages((cur) => {
      const byId = new Map(cur.map((m) => [m.id, m]));
      for (const m of more) byId.set(m.id, m);
      const all = [...byId.values()].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
      last.current = all[all.length - 1]?.createdAt ?? last.current;
      return all;
    });
  }, []);

  const applyState = useCallback((state: NdMessageState[]) => {
    const byId = new Map(state.map((s) => [s.id, s]));
    setMessages((cur) => {
      let changed = false;
      const next = cur.map((m) => {
        const s = byId.get(m.id);
        if (!s || (s.readCount === m.readCount && s.deleted === m.deleted)) return m;
        changed = true;
        return { ...m, readCount: s.readCount, deleted: s.deleted, deletedByName: s.deletedByName, ...(s.deleted && !opts?.isAdmin ? { body: "", file: null } : {}) };
      });
      return changed ? next : cur;
    });
  }, [opts?.isAdmin]);

  const poll = useCallback(async () => {
    if (!site) return;
    try {
      const page = await ndApi.messages(site, last.current ?? undefined);
      add(page.messages);
      applyState(page.state);
      setBotBusy(page.bot?.label ?? null);
      setLoadError(null);
    } catch (e) {
      // The first load shows the error; later polls try again quietly.
      if (!last.current) setLoadError(e instanceof ApiError ? e : new ApiError("Could not load the chat.", 0));
    } finally {
      setLoaded(true);
    }
  }, [site, add, applyState]);

  // A new plant: start from an empty chat.
  useEffect(() => {
    setMessages([]);
    setLoaded(false);
    last.current = null;
    seen.current.clear();
    void poll();
  }, [poll]);

  useEffect(() => {
    const t = setInterval(() => {
      if (document.visibilityState === "visible") void poll();
    }, botBusy ? BUSY_POLL_MS : POLL_MS);
    return () => clearInterval(t);
  }, [poll, botBusy]);

  // Messages from others now on screen: tell the server (the sender's blue ticks).
  useEffect(() => {
    if (!site || document.visibilityState !== "visible") return;
    const ids = messages.filter((m) => !m.mine && !m.deleted && !seen.current.has(m.id)).map((m) => m.id).slice(-200);
    if (!ids.length) return;
    ids.forEach((id) => seen.current.add(id));
    ndApi.markRead(site, ids).catch(() => ids.forEach((id) => seen.current.delete(id)));
  }, [messages, site]);

  // Stay at the newest message when it arrives, unless the user scrolled up to read older ones.
  useEffect(() => {
    const el = list.current;
    if (el && nearBottom.current) el.scrollTop = el.scrollHeight;
  }, [messages.length, botBusy]);

  async function send(body: string, attachment: File | null) {
    if (!site || (!body.trim() && !attachment)) return false;
    setSending(true);
    try {
      const ready = attachment && attachment.type.startsWith("image/") ? await shrinkPhoto(attachment) : attachment;
      await ndApi.send({ site, body: body.trim(), replyToId: replyTo?.id, file: ready });
      setReplyTo(null);
      nearBottom.current = true;
      await poll();
      return true;
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : "The message could not be sent.");
      return false;
    } finally {
      setSending(false);
    }
  }

  async function submit() {
    if (await send(text, file)) {
      setText("");
      setFile(null);
    }
  }

  function pick(f: File | null | undefined) {
    setAttachOpen(false);
    if (!f) return;
    if (!SENDABLE.test(f.type)) return toast.error("Send a photo, video, voice note or PDF.");
    setFile(f);
  }

  // ---- Voice notes: tap the mic to record, then Send or the bin. ----
  const [recording, setRecording] = useState(false);
  const [paused, setPaused] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const recorder = useRef<MediaRecorder | null>(null);
  const chunks = useRef<Blob[]>([]);
  const keep = useRef(false);
  const recordedMs = useRef(0);
  const stretchStart = useRef<number | null>(null);

  useEffect(() => {
    if (!recording) return;
    const t = setInterval(() => setElapsed(Math.floor((recordedMs.current + (stretchStart.current ? Date.now() - stretchStart.current : 0)) / 1000)), 250);
    return () => clearInterval(t);
  }, [recording]);

  async function startRecording() {
    const type = recorderType();
    if (!type || !navigator.mediaDevices?.getUserMedia) return toast.error("This phone cannot record voice notes here.");
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch {
      return toast.error("Allow the microphone for FieldServe to send voice notes.");
    }
    const rec = new MediaRecorder(stream, { mimeType: type });
    chunks.current = [];
    keep.current = false;
    recordedMs.current = 0;
    stretchStart.current = Date.now();
    rec.ondataavailable = (e) => e.data.size && chunks.current.push(e.data);
    rec.onstop = () => {
      stream.getTracks().forEach((t) => t.stop());
      setRecording(false);
      setPaused(false);
      setElapsed(0);
      if (!keep.current || !chunks.current.length) return;
      const ext = type.includes("mp4") ? "m4a" : type.includes("ogg") ? "ogg" : "webm";
      const blob = new Blob(chunks.current, { type: type.split(";")[0] });
      void send("", new File([blob], `voice-note.${ext}`, { type: blob.type }));
    };
    recorder.current = rec;
    rec.start(250);
    setRecording(true);
  }

  function stopRecording(sendIt: boolean) {
    keep.current = sendIt;
    recorder.current?.stop();
    recorder.current = null;
  }

  function togglePause() {
    const rec = recorder.current;
    if (!rec) return;
    if (rec.state === "recording") {
      rec.pause();
      if (stretchStart.current) recordedMs.current += Date.now() - stretchStart.current;
      stretchStart.current = null;
      setPaused(true);
    } else if (rec.state === "paused") {
      rec.resume();
      stretchStart.current = Date.now();
      setPaused(false);
    }
  }

  // ---- The ⌄ button or a long press on a message: Reply, Copy, Download, Info, Delete. ----
  const openMenu = (m: NdMessageDto, bubble: Element | null) => {
    setMenuAt(bubble?.getBoundingClientRect() ?? null);
    setMenuFor(m);
  };
  const pressStart = (m: NdMessageDto, bubble: Element) => {
    pressTimer.current = window.setTimeout(() => {
      navigator.vibrate?.(15);
      openMenu(m, bubble);
    }, 450);
  };
  const pressEnd = () => {
    if (pressTimer.current) window.clearTimeout(pressTimer.current);
    pressTimer.current = null;
  };
  /** Your own message within the time limit, or any person's message for Admin. Bot messages stay. */
  const canDelete = (m: NdMessageDto) =>
    !m.deleted && m.authorKind !== "BOT" && (opts?.isAdmin || (m.mine && Date.now() - new Date(m.createdAt).getTime() < ND_DELETE_MINUTES * 60_000));
  /** The office sees Info on every message, gate staff on their own (the same as on the web). */
  const isGate = opts?.isGate ?? true;
  const canInfo = (m: NdMessageDto) => !isGate || m.mine;
  /** Ticks on your own messages, and for the office on the bot's (did the gate read the result?). */
  const showTicks = (m: NdMessageDto) => !m.deleted && (m.mine || (!isGate && m.authorKind === "BOT"));
  const [downloading, setDownloading] = useState(false);
  function download(f: NonNullable<NdMessageDto["file"]>) {
    setDownloading(true);
    attachments
      .blob(f.id)
      .then((b) => saveFile(b, f.fileName || "file"))
      .catch((e) => toast.error(e instanceof Error ? e.message : "Could not download the file."))
      .finally(() => {
        setDownloading(false);
        setMenuFor(null);
      });
  }

  const jumpTo = (id: string) => {
    const el = document.getElementById(`nd-msg-${id}`);
    if (!el) return;
    el.scrollIntoView({ block: "center", behavior: "smooth" });
    setFlash(id);
    setTimeout(() => setFlash(null), 1500);
  };

  const dayOf = useCallback((iso: string) => new Date(iso).toLocaleDateString("en-CA", { timeZone }), [timeZone]);
  const dayLabel = (iso: string) => {
    const d = dayOf(iso);
    const now = Date.now();
    if (d === dayOf(new Date(now).toISOString())) return "Today";
    if (d === dayOf(new Date(now - 86_400_000).toISOString())) return "Yesterday";
    return new Date(iso).toLocaleDateString("en-GB", { timeZone, day: "numeric", month: "short", year: "numeric" });
  };
  const timeOf = (iso: string) => new Date(iso).toLocaleTimeString("en-GB", { timeZone, hour: "2-digit", minute: "2-digit" });
  const multiSite = (opts?.sites.length ?? 0) > 1;

  return (
    // Fills the screen between the app's top bar and its tabs.
    <div className="-m-4 flex h-[calc(100%+2rem)] flex-col">
      <div className="bg-card flex items-center gap-3 border-b px-3 py-2.5">
        {multiSite && (
          <Link to="/nd/chat" aria-label="Back to the plants" className="active:bg-muted -ml-1 rounded-full p-1.5">
            <ArrowLeft className="size-5" />
          </Link>
        )}
        <span className={`flex size-10 shrink-0 items-center justify-center rounded-full text-sm font-semibold text-white ${badgeColour(site)}`}>
          {initials(siteName)}
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate font-semibold">{siteName}</p>
          <p className="text-muted-foreground truncate text-xs">
            ND technicians, Core9 team and ND Bot · Plant {siteCode ?? site}
          </p>
        </div>
        <button
          type="button"
          aria-label="Search in the chat"
          onClick={() => (searching ? closeSearch() : setSearching(true))}
          className={`rounded-full p-2 ${searching ? "bg-muted" : "active:bg-muted"}`}
        >
          <Search className="size-5" />
        </button>
      </div>
      {searching && (
        <div className="bg-card flex items-center gap-1 border-b px-3 py-1.5">
          <input
            autoFocus
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setHit(0);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" && matches.length) setHit((h) => (h + 1) % matches.length);
            }}
            enterKeyHint="search"
            placeholder="Search messages"
            aria-label="Search messages"
            className="placeholder:text-muted-foreground min-w-0 flex-1 bg-transparent py-1.5 text-sm outline-none"
          />
          {query.trim() && (
            <span className="text-muted-foreground shrink-0 text-xs tabular-nums">
              {matches.length ? `${Math.min(hit, matches.length - 1) + 1}/${matches.length}` : "None"}
            </span>
          )}
          <button
            type="button"
            aria-label="Older match"
            disabled={!matches.length}
            onClick={() => setHit((h) => (h + 1) % matches.length)}
            className="active:bg-muted rounded-full p-1.5 disabled:opacity-40"
          >
            <ChevronUp className="size-5" />
          </button>
          <button
            type="button"
            aria-label="Newer match"
            disabled={!matches.length}
            onClick={() => setHit((h) => (h - 1 + matches.length) % matches.length)}
            className="active:bg-muted rounded-full p-1.5 disabled:opacity-40"
          >
            <ChevronDown className="size-5" />
          </button>
          <button type="button" aria-label="Close the search" onClick={closeSearch} className="active:bg-muted rounded-full p-1.5">
            <X className="size-5" />
          </button>
        </div>
      )}

      <div
        ref={list}
        className="bg-muted/30 flex-1 overflow-y-auto px-3 py-2"
        onScroll={(e) => {
          const el = e.currentTarget;
          nearBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 120;
        }}
      >
        {optsError && !opts && <LoadError error={optsError} onRetry={() => void reloadOpts()} />}
        {!loaded ? (
          <Spinner />
        ) : loadError && !messages.length ? (
          <LoadError error={loadError} onRetry={() => void poll()} />
        ) : messages.length === 0 ? (
          <p className="text-muted-foreground mx-auto mt-10 max-w-xs text-center text-sm">
            No messages yet. Send a vehicle number with the Bilty photo, or a screenshot of the iVehicle main screen, to start a test.
          </p>
        ) : (
          messages.map((m, i) => {
            const prev = messages[i - 1];
            const newDay = !prev || dayOf(prev.createdAt) !== dayOf(m.createdAt);
            const grouped =
              !newDay &&
              !!prev &&
              prev.authorName === m.authorName &&
              prev.authorKind === m.authorKind &&
              prev.mine === m.mine &&
              new Date(m.createdAt).getTime() - new Date(prev.createdAt).getTime() < GROUP_MS;
            const bot = m.authorKind === "BOT";
            const hidden = m.deleted && !m.body && !m.file;
            return (
              <div key={m.id}>
                {newDay && (
                  <p className="my-3 text-center">
                    <span className="bg-card text-muted-foreground rounded-md border px-2.5 py-1 text-xs font-medium shadow-sm">{dayLabel(m.createdAt)}</span>
                  </p>
                )}
                <div
                  id={`nd-msg-${m.id}`}
                  className={`flex items-end gap-2 rounded-lg transition-colors ${m.mine ? "justify-end" : "justify-start"} ${grouped ? "mt-1" : "mt-3"} ${
                    flash === m.id ? "bg-emerald-500/15" : hitId === m.id ? "bg-amber-400/20" : ""
                  }`}
                >
                  {!m.mine && (
                    <span
                      className={`flex size-7 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold ${grouped ? "invisible" : ""} ${
                        bot ? "bg-sky-600 text-white" : "bg-card border"
                      }`}
                      aria-hidden
                    >
                      {bot ? <Bot className="size-4" /> : initials(m.authorName)}
                    </span>
                  )}
                  <div
                    onContextMenu={(e) => {
                      e.preventDefault();
                      if (!m.deleted || opts?.isAdmin) openMenu(m, e.currentTarget);
                    }}
                    onTouchStart={(e) => (!m.deleted || opts?.isAdmin) && pressStart(m, e.currentTarget)}
                    onTouchEnd={pressEnd}
                    onTouchMove={pressEnd}
                    className={`relative max-w-[85%] rounded-2xl py-2 pr-7 pl-3 text-sm shadow-sm transition select-none ${
                      menuFor?.id === m.id ? "ring-2 ring-emerald-500/70" : ""
                    } ${
                      m.mine
                        ? "rounded-br-md bg-emerald-600 text-white dark:bg-emerald-700"
                        : bot
                          ? "rounded-bl-md border border-sky-500/30 bg-sky-50 text-sky-950 dark:bg-sky-950/70 dark:text-sky-50"
                          : "bg-card rounded-bl-md border"
                    }`}
                  >
                    {(!m.deleted || opts?.isAdmin) && (
                      <button
                        type="button"
                        aria-label="Message options"
                        onClick={(e) => openMenu(m, e.currentTarget.parentElement)}
                        className={`absolute top-1 right-1 flex size-6 items-center justify-center rounded-full ${
                          m.mine ? "text-white/80 active:bg-white/20" : "text-muted-foreground active:bg-black/10"
                        }`}
                      >
                        <ChevronDown className="size-4" />
                      </button>
                    )}
                    {!m.mine && !grouped && (
                      <p className={`mb-0.5 text-xs font-semibold ${bot ? "text-sky-700 dark:text-sky-300" : "text-emerald-700 dark:text-emerald-400"}`}>
                        {m.authorName}
                        {m.authorKind === "TEAM" && <span className="text-muted-foreground font-normal"> · Core9</span>}
                      </p>
                    )}
                    {m.replyTo && !hidden && (
                      <button
                        type="button"
                        onClick={() => jumpTo(m.replyTo!.id)}
                        className={`mb-1.5 flex w-full items-stretch gap-2 overflow-hidden rounded-lg border-l-4 text-left text-xs ${
                          m.mine ? "border-white/70 bg-black/15" : "border-emerald-500 bg-black/5 dark:bg-white/5"
                        }`}
                      >
                        <span className="min-w-0 flex-1 px-2 py-1">
                          <span className="block font-semibold">{m.replyTo.authorName}</span>
                          <span className="line-clamp-2 opacity-80">{snippet({ ...m.replyTo, deleted: m.replyTo.deleted })}</span>
                        </span>
                        {m.replyTo.fileKind === "PHOTO" && m.replyTo.fileId && (
                          <AuthImage id={m.replyTo.fileId} alt="" className="size-12 shrink-0 object-cover" />
                        )}
                      </button>
                    )}
                    {hidden ? (
                      <p className="flex items-center gap-1.5 italic opacity-75">
                        <Ban className="size-3.5" /> This message was deleted
                      </p>
                    ) : (
                      <>
                        {m.deleted && (
                          <p className="mb-1 text-[11px] font-medium italic opacity-80">
                            Deleted{m.deletedByName ? ` by ${m.deletedByName}` : ""} (only Admin sees it)
                          </p>
                        )}
                        {m.file && <MessageFile file={m.file} onView={setViewing} />}
                        {m.body && (bot ? <BotText body={m.body} /> : <p className="leading-relaxed break-words whitespace-pre-wrap">{searching ? <Highlight text={m.body} query={query} /> : m.body}</p>)}
                      </>
                    )}
                    <p className={`mt-0.5 flex items-center justify-end gap-1 text-[11px] ${m.mine ? "text-white/75" : "text-muted-foreground"}`}>
                      {timeOf(m.createdAt)}
                      {showTicks(m) &&
                        (m.readCount > 0 ? (
                          <CheckCheck className={`size-3.5 ${m.mine ? "text-sky-200" : "text-sky-600"}`} aria-label={`Read by ${m.readCount}`} />
                        ) : (
                          <Check className="size-3.5" aria-label="Sent" />
                        ))}
                    </p>
                  </div>
                </div>
              </div>
            );
          })
        )}
        {botBusy && <BotWorking label={botBusy} />}
      </div>

      <div className="bg-card space-y-2 border-t px-2 py-2">
        {replyTo && (
          <div className="bg-muted/60 flex items-start gap-2 rounded-lg border-l-4 border-emerald-500 px-2 py-1.5 text-xs">
            <div className="min-w-0 flex-1">
              <p className="font-semibold">Replying to {replyTo.mine ? "yourself" : replyTo.authorName}</p>
              <p className="text-muted-foreground truncate">{snippet(replyTo)}</p>
            </div>
            {replyTo.file?.kind === "PHOTO" && <AuthImage id={replyTo.file.id} alt="" className="size-10 shrink-0 rounded object-cover" />}
            <button type="button" aria-label="Cancel the reply" onClick={() => setReplyTo(null)} className="p-1">
              <X className="size-4" />
            </button>
          </div>
        )}
        {recording ? (
          <div className="flex items-center gap-2">
            <button type="button" aria-label="Delete the recording" onClick={() => stopRecording(false)} className="text-destructive rounded-full p-2.5">
              <Trash2 className="size-5" />
            </button>
            <div className="bg-muted/60 flex flex-1 items-center gap-2 rounded-full px-4 py-2.5">
              <span className={`size-2.5 rounded-full bg-red-600 ${paused ? "" : "animate-pulse"}`} />
              <span className="text-sm tabular-nums">{clock(elapsed)}</span>
              <span className="text-muted-foreground truncate text-xs">{paused ? "Paused" : "Recording…"}</span>
            </div>
            <button type="button" aria-label={paused ? "Go on recording" : "Pause the recording"} onClick={togglePause} className="rounded-full border p-2.5">
              {paused ? <Mic className="size-5 text-red-600" /> : <Pause className="size-5" />}
            </button>
            <button
              type="button"
              aria-label="Send the voice note"
              onClick={() => stopRecording(true)}
              className="flex size-11 items-center justify-center rounded-full bg-emerald-600 text-white shadow"
            >
              <Send className="size-5" />
            </button>
          </div>
        ) : (
          <div className="flex items-end gap-1.5">
            <button type="button" aria-label="Attach a photo or file" onClick={() => setAttachOpen(true)} className="text-muted-foreground rounded-full p-2.5" disabled={!site}>
              <Paperclip className="size-5" />
            </button>
            <textarea
              value={text}
              onChange={(e) => setText(e.target.value)}
              rows={1}
              maxLength={2000}
              placeholder="Type a message"
              aria-label="Message"
              className="bg-muted/50 max-h-32 min-h-11 flex-1 resize-none rounded-3xl px-4 py-2.5 text-base outline-none"
            />
            {text.trim() ? (
              <button
                type="button"
                aria-label="Send"
                onClick={() => void submit()}
                disabled={sending}
                className="flex size-11 shrink-0 items-center justify-center rounded-full bg-emerald-600 text-white shadow disabled:opacity-60"
              >
                {sending ? <Loader2 className="size-5 animate-spin" /> : <Send className="size-5" />}
              </button>
            ) : (
              <button
                type="button"
                aria-label="Record a voice note"
                onClick={() => void startRecording()}
                disabled={sending}
                className="flex size-11 shrink-0 items-center justify-center rounded-full bg-emerald-600 text-white shadow disabled:opacity-60"
              >
                {sending ? <Loader2 className="size-5 animate-spin" /> : <Mic className="size-5" />}
              </button>
            )}
          </div>
        )}
        <input ref={camera} type="file" accept="image/*" capture="environment" hidden onChange={(e) => (pick(e.target.files?.[0]), (e.target.value = ""))} />
        <input ref={gallery} type="file" accept="image/*,video/*" hidden onChange={(e) => (pick(e.target.files?.[0]), (e.target.value = ""))} />
        <input ref={document_} type="file" accept="application/pdf" hidden onChange={(e) => (pick(e.target.files?.[0]), (e.target.value = ""))} />
      </div>

      <Modal
        open={attachOpen}
        title="Send"
        onClose={() => setAttachOpen(false)}
        footer={
          <Button variant="outline" onClick={() => setAttachOpen(false)}>
            Cancel
          </Button>
        }
      >
        <div className="grid grid-cols-3 gap-2">
          {[
            { label: "Camera", icon: Camera, tone: "bg-rose-600", input: camera },
            { label: "Gallery", icon: ImageIcon, tone: "bg-violet-600", input: gallery },
            { label: "PDF", icon: FileText, tone: "bg-indigo-600", input: document_ },
          ].map(({ label, icon: Icon, tone, input }) => (
            <button key={label} type="button" onClick={() => input.current?.click()} className="active:bg-muted flex flex-col items-center gap-2 rounded-xl py-3">
              <span className={`flex size-12 items-center justify-center rounded-full text-white ${tone}`}>
                <Icon className="size-6" />
              </span>
              <span className="text-sm">{label}</span>
            </button>
          ))}
        </div>
      </Modal>

      {file && (
        <FilePreview
          file={file}
          caption={text}
          onCaption={setText}
          onClose={() => setFile(null)}
          onSend={() => void submit()}
          sending={sending}
          replyTo={replyTo ? `Replying to ${replyTo.mine ? "yourself" : replyTo.authorName}: ${snippet(replyTo)}` : null}
        />
      )}

      {viewing && <Viewer item={viewing} onClose={() => setViewing(null)} />}

      {menuFor && (
        <MessageMenu
          at={menuAt}
          mine={menuFor.mine}
          onClose={() => setMenuFor(null)}
          items={[
            !menuFor.deleted && {
              icon: Reply,
              label: "Reply",
              onClick: () => {
                setReplyTo(menuFor);
                setMenuFor(null);
              },
            },
            !!menuFor.body && {
              icon: Copy,
              label: "Copy",
              onClick: () => {
                void navigator.clipboard?.writeText(menuFor.body).then(
                  () => toast.success("Copied."),
                  () => toast.error("Could not copy."),
                );
                setMenuFor(null);
              },
            },
            !!menuFor.file && {
              icon: downloading ? Loader2 : Download,
              label: downloading ? "Downloading…" : "Download",
              onClick: () => !downloading && download(menuFor.file!),
            },
            canInfo(menuFor) && {
              icon: Info,
              label: "Info",
              onClick: () => {
                const id = menuFor.id;
                setMenuFor(null);
                setInfo("loading");
                ndApi.info(id).then(setInfo, (err) => {
                  setInfo(null);
                  toast.error(err instanceof ApiError ? err.message : "Could not load the info.");
                });
              },
            },
            canDelete(menuFor) && {
              icon: Trash2,
              label: "Delete",
              danger: true,
              onClick: () => {
                setDeleting(menuFor);
                setMenuFor(null);
              },
            },
          ]}
        />
      )}

      <Modal
        open={!!deleting}
        title="Delete for everyone?"
        description="Everyone in this chat sees “This message was deleted”."
        onClose={() => setDeleting(null)}
        footer={
          <>
            <Button
              variant="danger"
              onClick={() => {
                const m = deleting;
                setDeleting(null);
                if (!m) return;
                ndApi.remove(m.id).then(
                  () => {
                    toast.success("Message deleted.");
                    void poll();
                    setMessages((cur) => cur.map((x) => (x.id === m.id ? { ...x, deleted: true, ...(opts?.isAdmin ? {} : { body: "", file: null }) } : x)));
                  },
                  (e) => toast.error(e instanceof ApiError ? e.message : "Could not delete the message."),
                );
              }}
            >
              Delete
            </Button>
            <Button variant="outline" onClick={() => setDeleting(null)}>
              Cancel
            </Button>
          </>
        }
      />

      <Modal
        open={!!info}
        title="Message info"
        onClose={() => setInfo(null)}
        footer={
          <Button variant="outline" onClick={() => setInfo(null)}>
            Close
          </Button>
        }
      >
        {info === "loading" ? (
          <Spinner />
        ) : info ? (
          <div className="space-y-2 text-sm">
            <p className="text-muted-foreground">
              Sent by <span className="text-foreground font-medium">{info.authorName}</span> · {whenIn(info.createdAt, timeZone)}
            </p>
            {info.deleted && (
              <p className="text-destructive flex items-center gap-1.5">
                <Ban className="size-4" /> Deleted{info.deleted.by ? ` by ${info.deleted.by}` : ""} · {whenIn(info.deleted.at, timeZone)}
              </p>
            )}
            <p className="flex items-center gap-1.5 font-medium">
              <CheckCheck className="size-4 text-sky-600" /> Read by {info.readBy.length}
            </p>
            {info.readBy.length === 0 ? (
              <p className="text-muted-foreground">Nobody has read it yet.</p>
            ) : (
              <ul className="max-h-60 divide-y overflow-y-auto rounded-md border">
                {info.readBy.map((r) => (
                  <li key={r.name + r.readAt} className="flex items-center justify-between gap-2 px-3 py-2">
                    <span className="flex min-w-0 items-center gap-2">
                      <span className="bg-muted flex size-7 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold">{initials(r.name)}</span>
                      <span className="truncate">{r.name}</span>
                    </span>
                    <span className="text-muted-foreground shrink-0 text-xs">{whenIn(r.readAt, timeZone)}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        ) : null}
      </Modal>
    </div>
  );
}

type MenuItem = { icon: typeof Reply; label: string; onClick: () => void; danger?: boolean };

/**
 * A message's menu, opened next to the message like WhatsApp's: under its top corner when there is room, otherwise
 * above it, kept inside the screen. Tap outside (or Back) to close.
 */
function MessageMenu({ at, mine, items, onClose }: { at: DOMRect | null; mine: boolean; items: (MenuItem | false)[]; onClose: () => void }) {
  const shown = items.filter((i): i is MenuItem => !!i);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  const WIDTH = 200;
  const height = shown.length * 44 + 12 + (shown.some((i) => i.danger) ? 9 : 0);
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  let top = vh / 2 - height / 2;
  let left = vw / 2 - WIDTH / 2;
  let origin = "center";
  if (at) {
    const below = at.top + 30;
    top = below + height <= vh - 8 ? below : Math.max(8, Math.min(at.bottom, vh - 8) - 30 - height);
    // Your messages are on the right: the menu opens leftwards from their corner; others' open rightwards.
    left = mine ? at.right - WIDTH : at.left + Math.min(at.width, 120);
    left = Math.max(8, Math.min(left, vw - WIDTH - 8));
    origin = `${mine ? "right" : "left"} ${top === below ? "top" : "bottom"}`;
  }
  const danger = shown.filter((i) => i.danger);
  const normal = shown.filter((i) => !i.danger);
  const row = (i: MenuItem) => (
    <button
      key={i.label}
      type="button"
      role="menuitem"
      onClick={i.onClick}
      className={`active:bg-muted flex h-11 w-full items-center gap-3.5 px-4 text-left text-[15px] ${i.danger ? "text-destructive" : ""}`}
    >
      <i.icon className={`size-5 shrink-0 ${i.label.endsWith("…") ? "animate-spin" : ""}`} />
      {i.label}
    </button>
  );
  return (
    <div className="fixed inset-0 z-50" onClick={onClose} onContextMenu={(e) => e.preventDefault()}>
      <div
        role="menu"
        aria-label="Message options"
        onClick={(e) => e.stopPropagation()}
        className="bg-card animate-[nd-menu_120ms_ease-out] absolute overflow-hidden rounded-2xl border py-1.5 shadow-2xl"
        style={{ top, left, width: WIDTH, transformOrigin: origin }}
      >
        {normal.map(row)}
        {danger.length > 0 && normal.length > 0 && <div className="my-1 border-t" />}
        {danger.map(row)}
      </div>
    </div>
  );
}

/** "ND Bot · Testing JZ-8115 • • •" with bouncing dots, while the bot reads a photo or runs a test. */
/** `text` with every match of `query` marked (case ignored). */
function Highlight({ text, query }: { text: string; query: string }) {
  const q = query.trim();
  if (!q) return <>{text}</>;
  const safe = q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return (
    <>
      {text.split(new RegExp(`(${safe})`, "gi")).map((part, i) =>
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
      <p className={`font-semibold ${ok ? "text-emerald-700 dark:text-emerald-400" : "text-red-700 dark:text-red-400"}`}>{lines[0]}</p>
      {blocks
        .filter((b) => b.length)
        .map((block, i) => {
          const failed = block[0].startsWith("✖ ");
          return (
            <div key={i} className={failed ? "rounded-lg border border-red-500/25 bg-red-500/5 px-2.5 py-1.5" : ""}>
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
                  <p key={j} className={failed ? "text-xs opacity-80" : ""}>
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

/** The file of a message: a photo, a voice note, a video or a document. */
function MessageFile({
  file,
  onView,
}: {
  file: NonNullable<NdMessageDto["file"]>;
  onView: (v: { kind: "PHOTO" | "VIDEO"; id: string }) => void;
}) {
  const toast = useToast();
  const [opening, setOpening] = useState(false);
  if (file.kind === "PHOTO")
    return (
      <button type="button" onClick={() => onView({ kind: "PHOTO", id: file.id })} className="mb-1 block overflow-hidden rounded-lg" aria-label="Open the photo">
        <AuthImage id={file.id} alt={file.fileName} className="max-h-72 w-60 max-w-full object-cover" />
      </button>
    );
  if (file.kind === "AUDIO") return <VoiceNote id={file.id} />;
  if (file.kind === "VIDEO")
    return (
      <button
        type="button"
        onClick={() => onView({ kind: "VIDEO", id: file.id })}
        className="mb-1 flex h-36 w-60 max-w-full items-center justify-center rounded-lg bg-black/70 text-white"
        aria-label="Play the video"
      >
        <span className="flex size-12 items-center justify-center rounded-full bg-white/25">
          <Play className="size-6" />
        </span>
      </button>
    );
  return (
    <button
      type="button"
      disabled={opening}
      onClick={() => {
        setOpening(true);
        attachments
          .blob(file.id)
          .then((b) => openFile(b, file.fileName))
          .catch((e) => toast.error(e instanceof Error ? e.message : "Could not open the file."))
          .finally(() => setOpening(false));
      }}
      className="mb-1 flex w-60 max-w-full items-center gap-2 rounded-lg bg-black/10 px-2.5 py-2 text-left dark:bg-white/10"
    >
      {opening ? <Loader2 className="size-6 shrink-0 animate-spin" /> : <FileText className="size-6 shrink-0" />}
      <span className="min-w-0 flex-1 truncate text-sm">{file.fileName}</span>
    </button>
  );
}

const NOTE_BARS = 32;

/** The loudness of each part of a recording (0..1), for its waveform. Null when the phone cannot read the format. */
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

/** A voice note like WhatsApp's: play / pause, the waveform (the played part darker) and the time. */
function VoiceNote({ id }: { id: string }) {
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
        const blob = await attachments.blob(id);
        if (cancelled) return;
        objectUrl = URL.createObjectURL(blob);
        setUrl(objectUrl);
        const read = await peaksOf(await blob.arrayBuffer());
        if (cancelled) return;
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
  }, [id]);

  if (failed) return <p className="mb-1 text-xs italic opacity-80">The voice note could not load.</p>;
  const progress = duration > 0 ? Math.min(1, current / duration) : 0;
  return (
    <div className="mb-1 flex w-60 max-w-full items-center gap-2">
      <button
        type="button"
        onClick={() => {
          const a = audio.current;
          if (!a) return;
          if (a.paused) void a.play();
          else a.pause();
        }}
        disabled={!url}
        aria-label={playing ? "Pause the voice note" : "Play the voice note"}
        className="flex size-9 shrink-0 items-center justify-center rounded-full bg-black/10 disabled:opacity-50 dark:bg-white/15"
      >
        {!url ? <Loader2 className="size-4 animate-spin" /> : playing ? <Pause className="size-4" /> : <Play className="size-4" />}
      </button>
      <div className="min-w-0 flex-1">
        <div
          className="flex h-8 items-center gap-[2px]"
          onClick={(e) => {
            const a = audio.current;
            if (!a || !duration) return;
            const box = e.currentTarget.getBoundingClientRect();
            a.currentTime = Math.max(0, Math.min(1, (e.clientX - box.left) / box.width)) * duration;
            setCurrent(a.currentTime);
          }}
          role="slider"
          aria-label="Voice note position"
          aria-valuemin={0}
          aria-valuemax={Math.round(duration)}
          aria-valuenow={Math.round(current)}
        >
          {(peaks ?? Array(NOTE_BARS).fill(0.15)).map((p, i) => (
            <span
              key={i}
              className={`w-[3px] shrink-0 rounded-full ${(i + 0.5) / NOTE_BARS <= progress ? "bg-current opacity-90" : "bg-current opacity-35"}`}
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
            const d = e.currentTarget.duration;
            if (Number.isFinite(d) && d > 0) setDuration((cur) => cur || d);
          }}
        />
      )}
    </div>
  );
}

/** A photo or video full screen. */
function Viewer({ item, onClose }: { item: { kind: "PHOTO" | "VIDEO"; id: string }; onClose: () => void }) {
  const [videoUrl, setVideoUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (item.kind !== "VIDEO") return;
    let url: string | null = null;
    let cancelled = false;
    attachments.blob(item.id).then(
      (b) => {
        if (cancelled) return;
        url = URL.createObjectURL(b);
        setVideoUrl(url);
      },
      () => !cancelled && setFailed(true),
    );
    return () => {
      cancelled = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [item]);
  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-black" role="dialog" aria-label={item.kind === "PHOTO" ? "Photo" : "Video"}>
      <div className="flex justify-end p-2" style={{ paddingTop: "calc(env(safe-area-inset-top) + 0.5rem)" }}>
        <button type="button" aria-label="Close" onClick={onClose} className="rounded-full p-2 text-white">
          <X className="size-6" />
        </button>
      </div>
      <div className="flex min-h-0 flex-1 items-center justify-center p-2" style={{ paddingBottom: "calc(env(safe-area-inset-bottom) + 0.5rem)" }}>
        {item.kind === "PHOTO" ? (
          <AuthImage id={item.id} thumb={false} alt="Photo" className="max-h-full max-w-full object-contain" />
        ) : failed ? (
          <p className="text-sm text-white">The video could not load.</p>
        ) : videoUrl ? (
          <video src={videoUrl} controls autoPlay playsInline className="max-h-full max-w-full" />
        ) : (
          <Loader2 className="size-8 animate-spin text-white" />
        )}
      </div>
    </div>
  );
}

/** The chosen photo (or video, PDF) shown large before it is sent, with a caption box and Send, like WhatsApp. */
function FilePreview({
  file,
  caption,
  onCaption,
  onClose,
  onSend,
  sending,
  replyTo,
}: {
  file: File;
  caption: string;
  onCaption: (v: string) => void;
  onClose: () => void;
  onSend: () => void;
  sending: boolean;
  replyTo: string | null;
}) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    const u = URL.createObjectURL(file);
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [file]);
  const kind = useMemo(() => file.type.split("/")[0], [file]);
  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-black text-white" role="dialog" aria-label="Send a file">
      <div className="flex items-center gap-3 px-3 pb-2" style={{ paddingTop: "calc(env(safe-area-inset-top) + 0.5rem)" }}>
        <button type="button" aria-label="Close the preview" onClick={onClose} className="rounded-full p-2">
          <X className="size-6" />
        </button>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium">{file.name || "Photo"}</p>
          <p className="text-xs text-white/60">{sizeText(file.size)}</p>
        </div>
      </div>
      <div className="flex min-h-0 flex-1 items-center justify-center p-3">
        {!url ? null : kind === "image" ? (
          <img src={url} alt="Photo to send" className="max-h-full max-w-full rounded-lg object-contain" />
        ) : kind === "video" ? (
          <video src={url} controls playsInline className="max-h-full max-w-full rounded-lg" />
        ) : kind === "audio" ? (
          <audio src={url} controls className="w-full max-w-sm" />
        ) : (
          <div className="flex flex-col items-center gap-3 rounded-xl bg-white/10 px-10 py-8">
            <FileText className="size-14" />
            <p className="max-w-[16rem] truncate font-medium">{file.name}</p>
            <p className="text-xs text-white/60">PDF · {sizeText(file.size)}</p>
          </div>
        )}
      </div>
      <div className="space-y-2 px-3 pt-2" style={{ paddingBottom: "calc(env(safe-area-inset-bottom) + 0.75rem)" }}>
        {replyTo && <p className="truncate border-l-4 border-emerald-500 pl-2 text-xs text-white/70">{replyTo}</p>}
        <div className="flex items-end gap-2">
          <textarea
            value={caption}
            onChange={(e) => onCaption(e.target.value)}
            rows={1}
            maxLength={2000}
            placeholder="Add a caption"
            aria-label="Caption"
            className="max-h-32 min-h-11 flex-1 resize-none rounded-3xl bg-white/15 px-4 py-2.5 text-base text-white outline-none placeholder:text-white/50"
          />
          <button
            type="button"
            aria-label="Send"
            onClick={onSend}
            disabled={sending}
            className="flex size-12 shrink-0 items-center justify-center rounded-full bg-emerald-600 text-white shadow-md disabled:opacity-60"
          >
            {sending ? <Loader2 className="size-5 animate-spin" /> : <Send className="size-5" />}
          </button>
        </div>
      </div>
    </div>
  );
}
