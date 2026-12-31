"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Paperclip, Send, Sparkles, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";

type Job = {
  plate: string;
  ok?: boolean;
  code?: string;
  type?: string;
  date?: string;
  device?: string;
  location?: string;
  tech?: string;
  msg?: string;
  open?: boolean;
};
type Msg = { role: "user" | "assistant"; content: string; jobs?: Job[] };
type Att = { file: File; cat: string; url: string };

const CATS = ["Auto", "Before", "After", "During", "Supporting Documents"];

/** Only internal links (/records/…, /fleet/…) become links and **words** become bold; everything else stays text. */
function Rich({ text }: { text: string }) {
  const parts = text.split(/(\[[^\]]+\]\(\/(?![/\\])[^)\s]+\)|\*\*[^*\n]+\*\*)/g);
  return (
    <p className="text-sm whitespace-pre-wrap">
      {parts.map((p, i) => {
        const m = p.match(/^\[([^\]]+)\]\((\/(?![/\\])[^)\s]+)\)$/);
        return m ? (
          <Link key={i} href={m[2]} className="text-primary underline">
            {m[1]}
          </Link>
        ) : (
          <span key={i} className={/^\*\*[^*]+\*\*$/.test(p) ? "font-semibold" : undefined}>
            {p.replace(/^\*\*([^*]+)\*\*$/, "$1")}
          </span>
        );
      })}
    </p>
  );
}

/** A drafted (or already logged) job with its Verify / Open button (legacy chatReply). */
function JobCard({ j, onOpen }: { j: Job; onOpen: (code: string) => void }) {
  return (
    <div className="bg-background flex items-center gap-2 rounded-md border p-2 text-xs">
      <div className="min-w-0 flex-1">
        <span className="font-mono font-medium">{j.plate}</span>{" "}
        {j.ok ? (
          <span>
            · {j.type} · {j.date}
            {j.device ? ` · ${j.device}` : ""}
            {j.location ? ` · ${j.location}` : ""}
            {j.tech ? ` · ${j.tech}` : ""}
          </span>
        ) : (
          <span className="text-muted-foreground">{j.msg}</span>
        )}
      </div>
      {j.code && (j.ok || j.open) && (
        <Button size="sm" variant={j.ok ? "default" : "outline"} className="h-7" onClick={() => onOpen(j.code!)}>
          {j.ok ? "Verify" : "Open"}
        </Button>
      )}
    </div>
  );
}

/** Shown while the answer is on its way. The model can take up to a minute, so a long wait says so. */
function Thinking() {
  const [long, setLong] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setLong(true), 12_000);
    return () => clearTimeout(t);
  }, []);
  return (
    <p role="status" className="text-muted-foreground px-3 py-2 text-sm">
      <span className="thinking">{long ? "Still thinking, this can take a minute" : "Thinking"}</span>
      <span aria-hidden className="thinking-dots">
        <i>.</i>
        <i>.</i>
        <i>.</i>
      </span>
    </p>
  );
}

/**
 * The assistant (legacy copilot.js chat UI): answers questions from the portal's data, turns a work message into
 * draft records to verify, and attaches photos (read for plate / device / SIM and before/after) to the draft.
 */
export function AskPanel() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState(false);
  const [limits, setLimits] = useState<{ configured: boolean; images: boolean } | null>(null);
  const [atts, setAtts] = useState<Att[]>([]);
  const [lastDraft, setLastDraft] = useState("");
  const end = useRef<HTMLDivElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open || limits) return;
    fetch("/api/v1/ds/assistant")
      .then((r) => r.json())
      .then((j) => setLimits({ configured: !!j.data?.configured, images: !!j.data?.images }))
      .catch(() => setLimits({ configured: false, images: false }));
  }, [open, limits]);
  useEffect(() => {
    // Braces matter: newer Chrome returns a Promise here, and React would call it as the effect's clean-up.
    end.current?.scrollIntoView({ behavior: "smooth" });
  }, [msgs, busy]);

  const openRecord = (code: string) => {
    setOpen(false);
    router.push(`/ds/records/${encodeURIComponent(code)}/edit`);
  };

  const addFiles = (files: FileList | null) => {
    if (!files) return;
    setAtts((a) => [
      ...a,
      ...[...files].map((file) => ({
        file,
        cat: "Auto",
        url: file.type.startsWith("image/") ? URL.createObjectURL(file) : "",
      })),
    ]);
  };
  const cycleCat = (i: number) =>
    setAtts((a) => a.map((x, k) => (k === i ? { ...x, cat: CATS[(CATS.indexOf(x.cat) + 1) % CATS.length] } : x)));
  const removeAtt = (i: number) =>
    setAtts((a) => {
      if (a[i]?.url) URL.revokeObjectURL(a[i].url);
      return a.filter((_, k) => k !== i);
    });

  const send = async () => {
    const text = q.trim();
    if ((!text && !atts.length) || busy) return;
    const shown = text || `(${atts.length} file${atts.length > 1 ? "s" : ""})`;
    const next = [...msgs, { role: "user" as const, content: shown }];
    setMsgs(next);
    setQ("");
    setBusy(true);
    const sending = atts;
    try {
      let r: Response;
      if (sending.length) {
        const fd = new FormData();
        fd.set("text", text);
        if (lastDraft) fd.set("lastDraft", lastDraft);
        for (const a of sending) {
          fd.append("file", a.file);
          fd.append("cat", a.cat);
        }
        setAtts([]);
        r = await fetch("/api/v1/ds/assistant/photos", { method: "POST", body: fd });
      } else {
        r = await fetch("/api/v1/ds/assistant", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ messages: next.map(({ role, content }) => ({ role, content })) }),
        });
      }
      const j = await r.json();
      if (!r.ok) {
        if (sending.length) setAtts(sending);
        setMsgs([...next, { role: "assistant", content: j.message ?? "The assistant could not answer." }]);
        return;
      }
      const d = j.data as {
        reply: string;
        jobs?: Job[];
        target?: { code: string; plate: string; type: string; files: number };
        keepFiles?: boolean;
      };
      const jobs = [...(d.jobs ?? [])];
      if (d.target) {
        jobs.unshift({
          plate: d.target.plate,
          ok: true,
          code: d.target.code,
          type: d.target.type,
          date: `${d.target.files} files`,
        });
      }
      if (d.keepFiles) setAtts(sending);
      else for (const a of sending) if (a.url) URL.revokeObjectURL(a.url);
      const drafted = d.target?.code ?? jobs.find((x) => x.ok)?.code;
      if (drafted) setLastDraft(drafted);
      if (jobs.some((x) => x.ok)) router.refresh();
      setMsgs([...next, { role: "assistant", content: d.reply, jobs }]);
    } catch {
      if (sending.length) setAtts(sending);
      setMsgs([...next, { role: "assistant", content: "The assistant could not be reached." }]);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger asChild>
        <Button variant="ghost" size="sm" className="gap-1.5" aria-label="Core9 Assistant">
          <Sparkles className="size-4" />
          <span>
            <span className="hidden lg:inline">Core9 </span>Assistant
          </span>
        </Button>
      </SheetTrigger>
      <SheetContent className="flex w-full flex-col gap-0 sm:max-w-md">
        <SheetHeader>
          <SheetTitle>Core9 Assistant</SheetTitle>
        </SheetHeader>
        <div className="flex-1 space-y-3 overflow-y-auto px-4">
          {limits?.configured === false && (
            <p className="text-muted-foreground rounded-md border p-3 text-sm">
              No AI model is connected yet, so questions cannot be answered. Work messages still become drafts. An
              administrator connects it under Settings, Connections.
            </p>
          )}
          {!msgs.length && (
            <p className="text-muted-foreground text-sm">
              Ask: “How many vehicles are still to be serviced this quarter?” Or report work: “JW-2619 redo done, device
              6712345678”, with photos, and it becomes a draft for you to verify.
            </p>
          )}
          {msgs.map((m, i) => (
            <div
              key={i}
              className={
                m.role === "user"
                  ? "bg-primary text-primary-foreground ml-8 rounded-lg px-3 py-2"
                  : "bg-muted mr-8 space-y-2 rounded-lg px-3 py-2"
              }
            >
              <Rich text={m.content} />
              {m.jobs?.map((j, k) => <JobCard key={k} j={j} onOpen={openRecord} />)}
            </div>
          ))}
          {busy && <Thinking />}
          <div ref={end} />
        </div>
        {atts.length > 0 && (
          <div className="flex flex-wrap gap-2 border-t px-3 pt-3">
            {atts.map((a, i) => (
              <div key={i} className="relative w-20">
                {a.url ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={a.url} alt="" className="h-16 w-20 rounded object-cover" />
                ) : (
                  <div className="bg-muted flex h-16 w-20 items-center justify-center rounded text-xs">
                    {a.file.type.startsWith("video") ? "Video" : "File"}
                  </div>
                )}
                <button
                  type="button"
                  className="bg-background/90 absolute inset-x-0 bottom-0 truncate rounded-b text-xs"
                  title="Tap to change"
                  onClick={() => cycleCat(i)}
                >
                  {a.cat}
                </button>
                <button
                  type="button"
                  aria-label="Remove"
                  className="bg-background absolute -top-1.5 -right-1.5 rounded-full border"
                  onClick={() => removeAtt(i)}
                >
                  <X className="size-3" />
                </button>
              </div>
            ))}
            <p className="text-muted-foreground w-full text-xs">
              {limits?.images ? "Photos are read for plate, device and SIM. " : ""}Tap a label to set Before / After.
            </p>
          </div>
        )}
        <div className="flex gap-2 border-t p-3">
          <input
            ref={fileInput}
            type="file"
            multiple
            hidden
            accept="image/jpeg,image/png,image/webp,video/mp4,video/quicktime,video/webm,application/pdf"
            onChange={(e) => {
              addFiles(e.target.files);
              e.target.value = "";
            }}
          />
          <Button
            size="icon"
            variant="ghost"
            aria-label="Attach photos"
            title="Attach photos"
            onClick={() => fileInput.current?.click()}
          >
            <Paperclip />
          </Button>
          <Textarea
            rows={2}
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                void send();
              }
            }}
            placeholder="Ask a question or report work…"
          />
          <Button
            size="icon"
            aria-label="Send"
            disabled={busy || (!q.trim() && !atts.length)}
            onClick={() => void send()}
          >
            <Send />
          </Button>
        </div>
      </SheetContent>
    </Sheet>
  );
}
