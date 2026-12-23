import { useRef, useState } from "react";
import { Camera, Images, Loader2, Play, RotateCcw, Trash2, Video } from "lucide-react";
import { attachments } from "../api";
import { shrinkPhoto, videoSeconds } from "../lib/photo";
import { canCompressVideo, mb, pickVideo } from "../lib/videoCompress";
import { useToast } from "../ui/toast";
import { AuthImage } from "./AuthImage";
import { CameraCapture, canOpenCamera } from "./CameraCapture";
import { VideoRecorder, canRecordVideo } from "./VideoRecorder";

/** One photo or video of the grid: already on the server (`remoteId`) or chosen on the phone and waiting (`local`). */
export type PhotoItem = {
  key: string;
  slot: string | null;
  kind: "PHOTO" | "VIDEO";
  name: string;
  remoteId?: string;
  local?: { file: File; url: string };
};

type Slot = { key: string; label: string };

type Props = {
  title: string;
  /** One labeled box each; a new photo replaces the old one. */
  slots: readonly Slot[];
  items: PhotoItem[];
  /**
   * One short video (the Device video of an installation). `slot` tells this grid's video apart when a record has
   * one video per part (null = the video with no slot); left out, any video of the items is shown.
   */
  video?: { label: string; maxSeconds: number; slot?: string | null };
  /**
   * Extra photos without a label. `slot` marks this group's photos (an installation keeps "before" and "after" ones
   * apart); `legacy` also takes photos saved with no marker. Without `slot` the group holds the unmarked ones.
   */
  other?: { max: number; slot?: string; legacy?: boolean };
  /** Name of the group of other photos, "Other photos" when left out. */
  otherTitle?: string;
  disabled?: boolean;
  onPhoto: (slot: string | null, file: File) => Promise<void> | void;
  onVideo?: (file: File) => Promise<void> | void;
  onRemove: (item: PhotoItem) => Promise<void> | void;
  /** Shown under the title, e.g. how many labeled photos are still missing. */
  hint?: string;
};

/** Labeled photo boxes with the phone camera, a short video and "Other photos". Used by installations and jobs. */
export function PhotoGrid({ title, slots, items, video, other, otherTitle = "Other photos", disabled, onPhoto, onVideo, onRemove, hint }: Props) {
  const toast = useToast();
  const [busyKey, setBusyKey] = useState<string | null>(null);

  const bySlot = (slot: string) => items.find((i) => i.slot === slot && i.kind === "PHOTO");
  const videoItem = video
    ? items.find((i) => i.kind === "VIDEO" && (video.slot === undefined || (i.slot ?? null) === video.slot))
    : undefined;
  const others = items.filter(
    (i) => i.kind === "PHOTO" && (other?.slot ? i.slot === other.slot || (other.legacy && !i.slot) : !i.slot),
  );

  async function run(key: string, work: () => Promise<void> | void) {
    setBusyKey(key);
    try {
      await work();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not save the file.");
    } finally {
      setBusyKey(null);
    }
  }

  /** Saves one photo (from the camera or the gallery); returns whether it worked. */
  const photoSaver = (key: string, slot: string | null) => async (file: File): Promise<boolean> => {
    if (!file.type.startsWith("image/")) {
      toast.error("Choose a photo.");
      return false;
    }
    setBusyKey(key);
    try {
      await onPhoto(slot, await shrinkPhoto(file));
      return true;
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not save the file.");
      return false;
    } finally {
      setBusyKey(null);
    }
  };

  const videoSaver = async (file: File): Promise<boolean> => {
    if (!video || !onVideo) return false;
    if (!file.type.startsWith("video/")) {
      toast.error("Choose a video.");
      return false;
    }
    const seconds = await videoSeconds(file);
    if (seconds != null && seconds > video.maxSeconds + 0.5) {
      toast.error(`The video can be at most ${video.maxSeconds} seconds. Record a shorter one.`);
      return false;
    }
    setBusyKey("video");
    try {
      await onVideo(file);
      return true;
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not save the file.");
      return false;
    } finally {
      setBusyKey(null);
    }
  };

  return (
    <section className="bg-card space-y-3 rounded-xl border p-4">
      <div className="flex items-baseline justify-between gap-2">
        <h2 className="font-semibold">{title}</h2>
        <span className="text-muted-foreground text-xs">
          {slots.filter((s) => bySlot(s.key)).length + (videoItem ? 1 : 0)}/{slots.length + (video ? 1 : 0)}
        </span>
      </div>
      {/* <p className="text-muted-foreground text-xs">Tap a box to add a photo. Retake replaces it.</p> */}
      {hint && <p className="text-muted-foreground text-xs">{hint}</p>}

      <div className="grid grid-cols-2 gap-3">
        {slots.map((s) => (
          <Tile
            key={s.key}
            label={s.label}
            item={bySlot(s.key)}
            busy={busyKey === s.key}
            disabled={disabled}
            kind="PHOTO"
            save={photoSaver(s.key, s.key)}
            onRemove={(i) => run(s.key, () => onRemove(i))}
          />
        ))}
        {video && onVideo && (
          <Tile
            label={`${video.label} video (max ${video.maxSeconds}s)`}
            item={videoItem}
            busy={busyKey === "video"}
            disabled={disabled}
            kind="VIDEO"
            maxSeconds={video.maxSeconds}
            save={videoSaver}
            onRemove={(i) => run("video", () => onRemove(i))}
          />
        )}
      </div>

      {other && (
        <div className="space-y-2">
          <p className="text-sm font-medium">
            {otherTitle} <span className="text-muted-foreground font-normal">({others.length}/{other.max})</span>
          </p>
          {others.length > 0 && (
            <div className="grid grid-cols-3 gap-2">
              {others.map((o) => (
                <div key={o.key} className="relative">
                  <Thumb item={o} className="aspect-square w-full rounded-md object-cover" />
                  {!disabled && (
                    <button
                      type="button"
                      aria-label="Remove photo"
                      onClick={() => void run(o.key, () => onRemove(o))}
                      className="absolute top-1 right-1 rounded-md bg-black/70 p-1.5 text-white"
                    >
                      {busyKey === o.key ? <Loader2 className="size-4 animate-spin" /> : <Trash2 className="size-4" />}
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
          {!disabled && others.length < other.max && (
            <PickMenu
              kind="PHOTO"
              title={otherTitle}
              busy={busyKey === "other"}
              save={photoSaver("other", other.slot ?? null)}
              multi={{ room: other.max - others.length }}
              className="flex w-full items-center justify-center gap-2 rounded-md border border-dashed py-3 text-sm font-medium"
            >
              <Camera className="size-4" /> Add another photo
            </PickMenu>
          )}
        </div>
      )}
    </section>
  );
}

function Thumb({ item, className }: { item: PhotoItem; className: string }) {
  if (item.local) {
    return <img src={item.local.url} alt={item.name} className={className} />;
  }
  return <AuthImage id={item.remoteId!} alt={item.name} className={className} />;
}

const MENU_WIDTH = 208;

/**
 * A button that opens a small menu, the same as on the web portal: "Take photo" (or "Record video") opens the app's
 * own camera, "Choose from gallery" opens the phone's files. If the camera cannot open inside the page, the phone's
 * camera app is used instead.
 */
function PickMenu({
  kind,
  title,
  save,
  multi,
  maxSeconds,
  busy,
  className,
  children,
  label,
}: {
  kind: "PHOTO" | "VIDEO";
  /** Name shown at the top of the camera screen. */
  title: string;
  /** Saves one file; returns whether it worked. */
  save: (file: File) => Promise<boolean>;
  /** Other photos: the camera stays open for several shots and the gallery accepts several files. */
  multi?: { room: number };
  maxSeconds?: number;
  busy?: boolean;
  className: string;
  children: React.ReactNode;
  label?: string;
}) {
  const toast = useToast();
  const trigger = useRef<HTMLButtonElement>(null);
  const gallery = useRef<HTMLInputElement>(null);
  const phoneCamera = useRef<HTMLInputElement>(null);
  const [menu, setMenu] = useState<{ top: number; left: number } | null>(null);
  const [cam, setCam] = useState(false);
  const [rec, setRec] = useState(false);
  /** 0-100 while a video is being shrunk on the phone; null otherwise. */
  const [shrinking, setShrinking] = useState<number | null>(null);
  const isVideo = kind === "VIDEO";
  const nativeVideo = isVideo && canCompressVideo();

  // Android app: the video is picked and shrunk on the phone (720p, about 8-12 MB) before it is saved.
  const pickNative = async (source: "gallery" | "camera") => {
    try {
      setShrinking(0);
      const r = await pickVideo(source, maxSeconds, (p) => setShrinking(Math.round(p)));
      if (r.kind === "tooLong") return void toast.error(`The video is ${Math.round(r.seconds)} seconds; at most ${maxSeconds} seconds is allowed.`);
      if (r.kind === "cancelled") return;
      setShrinking(null);
      const ok = await save(r.file);
      if (ok && r.compressed) toast.success(`Video compressed from ${mb(r.originalSize)} to ${mb(r.file.size)}.`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "The video could not be prepared.");
    } finally {
      setShrinking(null);
    }
  };
  const accept = isVideo ? "video/*" : "image/*";

  // Place the menu under the button (above it when there is no room), kept inside the screen.
  const openMenu = () => {
    if (!trigger.current) return;
    const r = trigger.current.getBoundingClientRect();
    const height = 104;
    const below = r.bottom + 6 + height <= window.innerHeight;
    const left = Math.min(Math.max(8, r.left + r.width / 2 - MENU_WIDTH / 2), window.innerWidth - MENU_WIDTH - 8);
    setMenu({ top: below ? r.bottom + 6 : r.top - 6 - height, left });
  };

  const openCamera = () => {
    setMenu(null);
    if (isVideo ? canRecordVideo() : canOpenCamera()) return isVideo ? setRec(true) : setCam(true);
    if (nativeVideo) return void pickNative("camera");
    phoneCamera.current?.click();
  };

  const openGallery = () => {
    setMenu(null);
    if (nativeVideo) return void pickNative("gallery");
    gallery.current?.click();
  };

  const chosen = async (files: FileList | null) => {
    const list = Array.from(files ?? []);
    for (const input of [gallery.current, phoneCamera.current]) if (input) input.value = "";
    if (list.length === 0) return;
    const room = multi ? Math.max(0, multi.room) : 1;
    if (list.length > room && multi) toast.error(room > 0 ? `Only ${room} more photo${room === 1 ? "" : "s"} fit${room === 1 ? "s" : ""}; the rest were skipped.` : "This section is full.");
    for (const file of list.slice(0, Math.max(1, room))) await save(file);
  };

  return (
    <>
      <button
        ref={trigger}
        type="button"
        disabled={busy || shrinking != null}
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={!!menu}
        onClick={openMenu}
        className={`${className} disabled:opacity-60`}
      >
        {busy ? <Loader2 className="size-5 animate-spin" /> : children}
      </button>

      {menu && (
        <>
          <button type="button" aria-label="Close menu" className="fixed inset-0 z-40 cursor-default" onClick={() => setMenu(null)} />
          <div
            role="menu"
            className="bg-card fixed z-50 rounded-lg border p-1 text-sm shadow-lg"
            style={{ top: menu.top, left: menu.left, width: MENU_WIDTH }}
          >
            <button type="button" role="menuitem" onClick={openCamera} className="active:bg-accent flex w-full items-center gap-2 rounded-md px-3 py-2.5 text-left">
              {isVideo ? <Video className="size-4" /> : <Camera className="size-4" />} {isVideo ? "Record video" : "Take photo"}
            </button>
            <button type="button" role="menuitem" onClick={openGallery} className="active:bg-accent flex w-full items-center gap-2 rounded-md px-3 py-2.5 text-left">
              <Images className="size-4" /> Choose from gallery
            </button>
          </div>
        </>
      )}

      {cam && (
        <CameraCapture
          open
          mode={multi ? "multi" : "single"}
          title={title}
          room={multi?.room}
          onClose={() => setCam(false)}
          onShot={save}
        />
      )}
      {shrinking != null && (
        <div role="status" aria-live="polite" className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-6">
          <div className="bg-card w-full max-w-xs space-y-3 rounded-lg p-4 text-center text-sm shadow-lg">
            <Loader2 className="mx-auto size-6 animate-spin" />
            <p className="font-medium">{shrinking > 0 ? `Compressing video… ${shrinking}%` : "Preparing video…"}</p>
            <div className="bg-muted h-2 overflow-hidden rounded-full">
              <div className="bg-primary h-full transition-all" style={{ width: `${shrinking}%` }} />
            </div>
            <p className="text-muted-foreground text-xs">Keep the app open. This works without a signal.</p>
          </div>
        </div>
      )}
      {rec && (
        <VideoRecorder
          open
          title={title}
          maxSeconds={maxSeconds}
          onClose={() => setRec(false)}
          onShot={save}
          onPhoneCamera={nativeVideo ? () => void pickNative("camera") : undefined}
        />
      )}

      {/* The phone's camera app, used only when the camera cannot open inside the page. */}
      <input ref={phoneCamera} type="file" accept={accept} capture="environment" className="hidden" onChange={(e) => void chosen(e.target.files)} />
      {/* The gallery: any photo or video saved on the phone. */}
      <input ref={gallery} type="file" accept={accept} multiple={!!multi} className="hidden" onChange={(e) => void chosen(e.target.files)} />
    </>
  );
}

function Tile({
  label,
  item,
  busy,
  disabled,
  kind,
  maxSeconds,
  save,
  onRemove,
}: {
  label: string;
  item?: PhotoItem;
  busy: boolean;
  disabled?: boolean;
  kind: "PHOTO" | "VIDEO";
  maxSeconds?: number;
  save: (file: File) => Promise<boolean>;
  onRemove: (item: PhotoItem) => void;
}) {
  const isVideo = kind === "VIDEO";
  const Icon = isVideo ? Video : Camera;
  return (
    <div className="space-y-1.5">
      <p className="truncate text-xs font-medium">{label}</p>
      {item ? (
        <div className="space-y-1.5">
          {isVideo ? <VideoPreview item={item} /> : <Thumb item={item} className="aspect-[4/3] w-full rounded-md object-cover" />}
          {!disabled && (
            <div className="grid grid-cols-2 gap-1.5">
              <PickMenu
                kind={kind}
                title={label}
                busy={busy}
                save={save}
                maxSeconds={maxSeconds}
                label={`Retake ${label}`}
                className="bg-muted flex items-center justify-center gap-1 rounded-md py-2 text-xs font-medium"
              >
                <RotateCcw className="size-3.5" /> Retake
              </PickMenu>
              <button
                type="button"
                disabled={busy}
                onClick={() => onRemove(item)}
                aria-label={`Delete ${label}`}
                className="bg-muted text-destructive flex items-center justify-center gap-1 rounded-md py-2 text-xs font-medium disabled:opacity-60"
              >
                <Trash2 className="size-3.5" /> Delete
              </button>
            </div>
          )}
        </div>
      ) : (
        <PickMenu
          kind={kind}
          title={label}
          busy={busy}
          save={save}
          maxSeconds={maxSeconds}
          label={`Add ${label}`}
          className="text-muted-foreground flex aspect-[4/3] w-full items-center justify-center rounded-md border-2 border-dashed"
        >
          <Icon className="size-7" />
        </PickMenu>
      )}
    </div>
  );
}

/** A saved video is fetched when tapped (it needs the sign-in header); a chosen one plays straight away. */
function VideoPreview({ item }: { item: PhotoItem }) {
  const [url, setUrl] = useState<string | null>(item.local?.url ?? null);
  const [loading, setLoading] = useState(false);
  const toast = useToast();
  if (url) return <video src={url} controls playsInline className="aspect-[4/3] w-full rounded-md bg-black object-contain" />;
  return (
    <button
      type="button"
      onClick={async () => {
        setLoading(true);
        try {
          setUrl(URL.createObjectURL(await attachments.blob(item.remoteId!, false)));
        } catch {
          toast.error("Could not load the video.");
        } finally {
          setLoading(false);
        }
      }}
      className="bg-muted flex aspect-[4/3] w-full flex-col items-center justify-center gap-1 rounded-md text-xs font-medium"
    >
      {loading ? <Loader2 className="size-6 animate-spin" /> : <Play className="size-6" />}
      Play video
    </button>
  );
}
