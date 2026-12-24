"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Textarea } from "@/components/ui/textarea";
import { parseMessageAction } from "@/modules/ds/paste/paste.actions";

/** One job read from the message (see parseMessageAction). */
type J = {
  vid: string;
  plate: string;
  known: boolean;
  type: string;
  date: string;
  time: string;
  who: string[];
  serials: string[];
  sim: string;
  location: string;
  tamper: boolean;
  other: boolean;
  photos: number;
  videos: number;
  text: string;
};

/** Paste a field message (legacy paste.js:68-123): read it, then open each job in the record form pre-filled. */
export function PasteReader() {
  const [raw, setRaw] = useState("");
  const [jobs, setJobs] = useState<J[] | null>(null);
  const [pending, start] = useTransition();

  const formHref = (j: J) => {
    const q = new URLSearchParams();
    if (j.vid) q.set("vid", j.vid);
    if (j.type) q.set("type", j.type);
    if (j.date) q.set("date", j.date);
    if (j.time) q.set("time", j.time);
    if (j.serials[0]) q.set("device", j.serials[0]);
    if (j.location) q.set("location", j.location);
    if (j.who[0]) q.set("tech", j.who[0]);
    q.set("notes", j.text.slice(0, 1500));
    return `/ds/records/new?${q.toString()}`;
  };

  return (
    <div className="space-y-4">
      <Card>
        <CardContent className="space-y-3">
          <p className="text-muted-foreground text-sm">
            Paste the technician&apos;s post, or several posts copied from the group. The portal reads the vehicle,
            activity, date, device and site, then opens the record form filled in. You attach the photos and sign as
            usual.
          </p>
          <Textarea
            rows={9}
            value={raw}
            onChange={(e) => setRaw(e.target.value)}
            placeholder={
              "e.g.\n7/21/26, 4:34 PM - Ahsan C9: Before new installation Unilever JW-5218 Karachi kdc\n7/21/26, 5:52 PM - Ahsan C9: After new installation JW-5218 device 67152501802 sim 0311-0411061"
            }
          />
          <div className="flex gap-2">
            <Button
              disabled={pending || !raw.trim()}
              onClick={() =>
                start(async () => {
                  const res = await parseMessageAction(raw);
                  if (!res.ok) toast.error(res.error);
                  else setJobs(res.data as J[]);
                })
              }
            >
              {pending && <Loader2 className="animate-spin" />} Read message
            </Button>
            <Button
              variant="ghost"
              onClick={() => {
                setRaw("");
                setJobs(null);
              }}
            >
              Clear
            </Button>
          </div>
        </CardContent>
      </Card>
      {jobs && !jobs.length && (
        <p className="text-muted-foreground text-sm">
          No vehicle number found. Check the post includes the plate, e.g. JW-5218.
        </p>
      )}
      {jobs?.map((j, i) => (
        <Card key={i} className="py-4">
          <CardContent className="space-y-2 px-4">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-mono text-lg font-semibold">{j.plate}</span>
              {!j.known && <Badge variant="destructive">Not in the fleet</Badge>}
              {j.type ? (
                <Badge variant="secondary">{j.type}</Badge>
              ) : (
                <Badge variant="outline">Activity not clear</Badge>
              )}
              {j.tamper && <Badge variant="destructive">Tampering mentioned</Badge>}
              {j.other && <Badge variant="outline">Mentions another client</Badge>}
              <span className="text-muted-foreground text-xs">
                {j.date} {j.time} {j.who.length ? `· ${j.who.join(", ")}` : ""} {j.location ? `· ${j.location}` : ""}
              </span>
              {j.known && (
                <Button size="sm" className="ml-auto" asChild>
                  <Link href={formHref(j)}>Open in the form</Link>
                </Button>
              )}
            </div>
            <div className="text-muted-foreground flex flex-wrap gap-3 text-xs">
              {j.serials.length > 0 && <span>Device {j.serials.join(", ")}</span>}
              {j.sim && <span>SIM {j.sim}</span>}
              {(j.photos > 0 || j.videos > 0) && (
                <span>
                  {j.photos} photo{j.photos === 1 ? "" : "s"}, {j.videos} video{j.videos === 1 ? "" : "s"} in the post
                  (attach them in the form)
                </span>
              )}
            </div>
            <p className="line-clamp-3 text-sm">{j.text}</p>
          </CardContent>
        </Card>
      ))}
    </div>
  );
}
