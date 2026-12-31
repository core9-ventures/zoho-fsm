"use client";

import { ImageOff, RotateCcw, RotateCw, Trash2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { toast } from "sonner";
import { Tilt } from "@/components/lean";
import { ReasonDialog } from "@/components/ds/domain/reason-dialog";
import { NativeSelect } from "@/components/forms/field";
import { COUNT_AGAIN } from "@/components/overview/screen-widgets";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { formatDay } from "@/lib/ds/format";
import { labelPictureAction, removePictureAction, turnPictureAction } from "@/modules/ds/pictures/pictures.actions";
import type { Picture } from "@/modules/ds/pictures/pictures.service";

/** One picture: the whole photo, what it is, where it belongs, and the turn and label controls. */
export function PictureCard({ picture: p, labels, canEdit, canRemove = false }: { picture: Picture; labels: string[]; canEdit: boolean; canRemove?: boolean }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const changed = () => {
    router.refresh();
    window.dispatchEvent(new Event(COUNT_AGAIN));
  };
  const run = (what: () => Promise<{ ok: boolean; error?: string }>) =>
    start(async () => {
      const res = await what();
      if (res.ok) changed();
      else toast.error(res.error ?? "Something went wrong. Please try again.");
    });
  const url = `/api/v1/attachments/${p.id}?inline=1&v=${p.version}`;
  // An old label that is not on the list stays visible until somebody picks another.
  const options = p.category && !labels.includes(p.category) ? [p.category, ...labels] : labels;

  return (
    <li className="bg-card flex flex-col overflow-hidden rounded-lg border">
      {p.state === "ok" ? (
        <a href={url} target="_blank" rel="noopener noreferrer" className="bg-muted block">
          <Tilt>
          {/* eslint-disable-next-line @next/next/no-img-element -- private file route, not a static asset */}
          <img
            src={`${url}&thumb=1`}
            alt={`${p.category ?? "Picture"} of ${p.visit.plate}`}
            className={`aspect-[4/3] w-full object-contain ${pending ? "opacity-40" : ""}`}
            loading="lazy"
          />
          </Tilt>
        </a>
      ) : (
        <div className="bg-muted text-muted-foreground flex aspect-[4/3] flex-col items-center justify-center gap-2 text-xs">
          <ImageOff className="size-6" />
          {p.state === "missing" ? (
            "The file is not on the server"
          ) : (
            <a href={url} className="hover:underline">
              This format cannot be shown. Download it
            </a>
          )}
        </div>
      )}
      <div className="flex flex-1 flex-col gap-2 p-3">
        <div className="flex items-start justify-between gap-2">
          <Link href={p.folder ? `/ds/fleet/${encodeURIComponent(p.visit.vid)}` : `/ds/records/${encodeURIComponent(p.visit.code)}`} className="min-w-0 hover:underline">
            <span className="block truncate font-mono text-sm font-medium">{p.visit.plate}</span>
            <span className="text-muted-foreground block truncate text-xs">
              {p.visit.type} · {p.visit.date ? formatDay(p.visit.date) : "no date"}
            </span>
          </Link>
          {p.old && <Badge variant="secondary">Old portal</Badge>}
        </div>
        <div className="mt-auto flex items-center gap-1">
          {canEdit ? (
            <>
              <NativeSelect
                className="h-8 min-w-0 flex-1 text-xs"
                aria-label={`Label of this picture of ${p.visit.plate}`}
                value={p.category ?? ""}
                disabled={pending}
                onChange={(e) => run(() => labelPictureAction(p.id, e.target.value))}
              >
                <option value="">No label</option>
                {options.map((l) => (
                  <option key={l} value={l} disabled={!labels.includes(l)}>
                    {l}
                  </option>
                ))}
              </NativeSelect>
              {p.state === "ok" && (
                <>
                  <Button
                    size="icon"
                    variant="ghost"
                    className="size-8"
                    title="Turn left"
                    aria-label="Turn left"
                    disabled={pending}
                    onClick={() => run(() => turnPictureAction(p.id, 270))}
                  >
                    <RotateCcw />
                  </Button>
                  <Button
                    size="icon"
                    variant="ghost"
                    className="size-8"
                    title="Turn right"
                    aria-label="Turn right"
                    disabled={pending}
                    onClick={() => run(() => turnPictureAction(p.id, 90))}
                  >
                    <RotateCw />
                  </Button>
                </>
              )}
            </>
          ) : (
            <span className="text-muted-foreground text-xs">{p.category ?? "No label"}</span>
          )}
          {canRemove && p.folder && (
            <ReasonDialog
              trigger={
                <Button size="icon" variant="ghost" className="size-8" title="Delete picture" aria-label={`Delete this picture of ${p.visit.plate}`} disabled={pending}>
                  <Trash2 />
                </Button>
              }
              title="Delete picture"
              label="Why is it deleted?"
              note={`It leaves ${p.visit.plate} and every list.`}
              confirm="Delete"
              run={(reason) => removePictureAction(p.id, reason)}
              onDone={changed}
            />
          )}
        </div>
      </div>
    </li>
  );
}
