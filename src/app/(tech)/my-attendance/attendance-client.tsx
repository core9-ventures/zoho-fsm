"use client";

import { Camera, Loader2, MapPin, ShieldOff } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { CameraCapture } from "@/components/domain/camera-capture";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { readFix, type Fix } from "@/lib/geo";
import { checkFence, hoursText, type MyAttendance, type WorkOption } from "@/modules/attendance/attendance.schema";

/** What the picture is for: starting somewhere, or ending (for a job: finished, or to be continued). */
type Step = { title: string; url: string; fields: Record<string, string>; fix: Fix | null };
const ANYWHERE: WorkOption = { name: "Other place", note: "Where you are now", site: null };

export function AttendanceClient({ me }: { me: MyAttendance }) {
  const router = useRouter();
  const [step, setStep] = useState<Step | null>(null);
  const [finding, setFinding] = useState("");
  const [problem, setProblem] = useState("");

  const locate = async (what: string) => {
    setProblem("");
    setFinding(what);
    const fix = await readFix(15_000);
    setFinding("");
    return fix;
  };

  const start = async (o: WorkOption) => {
    const fix = await locate(o.name);
    // The same rule the server uses, so nobody takes a picture for nothing. The server decides.
    const check = checkFence({ site: o.site, fix, off: me.checkOff, name: o.name, job: !!o.workOrderId });
    if ("refuse" in check) return setProblem(check.refuse);
    const fields: Record<string, string> = o.workOrderId ? { workOrderId: o.workOrderId } : o.placeId ? { placeId: o.placeId } : {};
    setStep({ title: `Start: ${o.name}`, url: "/api/v1/field/attendance", fields, fix });
  };
  const end = async (job?: "done" | "later") => {
    const fix = await locate(job ?? "end");
    setStep({ title: `End: ${me.open!.place}`, url: `/api/v1/field/attendance/${me.open!.id}/end`, fields: job ? { job } : {}, fix });
  };

  const send = async (file: File) => {
    const { url, fields, fix } = step!;
    const body = new FormData();
    body.append("file", file);
    for (const [key, value] of Object.entries(fields)) body.append(key, value);
    if (fix) for (const [key, value] of Object.entries(fix)) body.append(key, String(value));
    const res = await fetch(url, { method: "POST", body }).catch(() => null);
    const json = (await res?.json().catch(() => null)) as { message?: string; data?: { jobNote?: string | null } } | null;
    if (!res?.ok) {
      const message = json?.message ?? "It could not be saved. Check your connection and try again.";
      toast.error(message);
      setProblem(message);
      return false;
    }
    toast.success(json?.message ?? "Saved.");
    if (json?.data?.jobNote) setProblem(`Your attendance is saved, but the job itself was not changed: ${json.data.jobNote}`);
    router.refresh();
    return true;
  };

  const busy = (what: string) => (finding === what ? <Loader2 className="animate-spin" /> : <Camera />);
  const options = me.anywhere || me.checkOff ? [...me.options, ANYWHERE] : me.options;

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-semibold">Attendance</h1>
        <p className="text-muted-foreground text-sm">Take a picture of yourself when you start and when you end. Your location is saved with it.</p>
      </div>

      {problem && (
        <p role="alert" className="rounded-md border border-amber-500/60 px-3 py-2 text-sm text-amber-700 dark:text-amber-400">
          {problem}
        </p>
      )}
      {me.checkOff && (
        <p className="text-muted-foreground flex items-center gap-2 text-sm">
          <ShieldOff className="size-4 shrink-0" /> The office switched your location check off{me.offReason && `: ${me.offReason}`}
        </p>
      )}

      {me.open ? (
        <Card className="border-emerald-500/60">
          <CardContent className="space-y-4">
            <div>
              <p className="text-sm font-medium text-emerald-600">On duty since {me.open.start}</p>
              <p className="text-lg leading-snug font-semibold">{me.open.place}</p>
            </div>
            {me.open.workOrderId ? (
              <div className="grid gap-2">
                <Button size="lg" onClick={() => end("done")} disabled={!!finding}>
                  {busy("done")} End, job is finished
                </Button>
                <Button size="lg" variant="outline" onClick={() => end("later")} disabled={!!finding}>
                  {busy("later")} End, job continues later
                </Button>
              </div>
            ) : (
              <Button size="lg" className="w-full" onClick={() => end()} disabled={!!finding}>
                {busy("end")} End
              </Button>
            )}
          </CardContent>
        </Card>
      ) : (
        <section className="space-y-2">
          <h2 className="text-muted-foreground text-sm font-semibold">Where are you working?</h2>
          {options.map((o) => (
            <Card key={o.workOrderId ?? o.placeId ?? "any"}>
              <CardContent className="flex items-center gap-3">
                <MapPin className="text-muted-foreground size-5 shrink-0" />
                <div className="min-w-0 flex-1">
                  <p className="leading-snug font-medium">{o.name}</p>
                  <p className="text-muted-foreground text-xs">{o.note}</p>
                </div>
                <Button onClick={() => start(o)} disabled={!!finding} aria-label={`Start at ${o.name}`}>
                  {busy(o.name)} Start
                </Button>
              </CardContent>
            </Card>
          ))}
        </section>
      )}
      {finding && <p className="text-muted-foreground text-center text-sm">Finding your location…</p>}

      {me.entries.length > 0 && (
        <section className="space-y-2">
          <h2 className="text-muted-foreground text-sm font-semibold">Last two weeks</h2>
          <ul className="divide-y rounded-lg border">
            {me.entries.map((e) => (
              <li key={e.id} className="flex items-center gap-3 px-3 py-2.5 text-sm">
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium">{e.place}</p>
                  <p className="text-muted-foreground text-xs">
                    {e.day === me.today ? "Today" : new Date(`${e.day}T12:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" })}, {e.start} to {e.end}
                    {e.endedBy && ", end entered by the office"}
                  </p>
                </div>
                <span className="tabular-nums">{hoursText(e.minutes ?? 0)}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {step && <CameraCapture open front mode="single" title={step.title} onClose={() => setStep(null)} onShot={send} />}
    </div>
  );
}
