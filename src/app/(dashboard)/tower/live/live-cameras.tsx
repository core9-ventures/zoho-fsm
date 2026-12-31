"use client";

import { useState } from "react";
import { CircleStop, Play } from "lucide-react";
import { LivePlayer } from "@/components/live-video/live-player";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { LIVE_CAMERAS, LIVE_MINUTES } from "@/modules/tower/live.rules";

/** The cameras of one vehicle. Nothing opens before "Watch live" is pressed. */
export function LiveCameras({ vehicleId, ready }: { vehicleId: string; ready: boolean }) {
  const [picked, setPicked] = useState<number[]>(LIVE_CAMERAS.slice(0, 2).map((c) => c.channel));
  const [watching, setWatching] = useState(false);
  const shown = LIVE_CAMERAS.filter((c) => picked.includes(c.channel));

  return (
    <div className="space-y-4">
      <fieldset disabled={watching} className="space-y-2">
        <legend className="text-sm font-medium">Cameras</legend>
        <div className="flex flex-wrap gap-x-5 gap-y-2">
          {LIVE_CAMERAS.map((c) => (
            <label key={c.channel} className={`flex items-center gap-2 text-sm ${watching ? "opacity-60" : "cursor-pointer"}`}>
              <Checkbox
                checked={picked.includes(c.channel)}
                disabled={watching}
                onCheckedChange={(on) => setPicked((was) => (on === true ? [...was, c.channel] : was.filter((x) => x !== c.channel)))}
              />
              {c.label}
            </label>
          ))}
        </div>
      </fieldset>
      <div className="flex flex-wrap items-center gap-3">
        {watching ? (
          <Button variant="outline" onClick={() => setWatching(false)}>
            <CircleStop /> Stop
          </Button>
        ) : (
          <Button disabled={!ready || !shown.length} onClick={() => setWatching(true)}>
            <Play /> Watch live
          </Button>
        )}
        <p className="text-muted-foreground text-xs">
          Live video uses the vehicle&apos;s SIM data. It stops by itself after {LIVE_MINUTES} minutes. Not every vehicle has all four cameras.
        </p>
      </div>
      {watching && (
        <div className={`grid gap-3 ${shown.length > 1 ? "sm:grid-cols-2" : ""}`}>
          {shown.map((c) => (
            <LivePlayer key={c.channel} vehicleId={vehicleId} channel={c.channel} label={c.label} />
          ))}
        </div>
      )}
    </div>
  );
}
