import { Capacitor, registerPlugin, type PluginListenerHandle } from "@capacitor/core";

/**
 * The app's own Android plugin (android/app/.../VideoCompressPlugin.java): picks a video from the gallery or the
 * phone's camera app and shrinks it on the phone to 720p (about 8-12 MB instead of 90-110 MB) before it is saved.
 * Works without a signal. Videos recorded with the app's own recorder are already small and do not use it.
 */
type Picked = {
  cancelled?: boolean;
  tooLong?: boolean;
  seconds?: number;
  path?: string;
  size?: number;
  originalSize?: number;
  compressed?: boolean;
  mimeType?: string;
};

interface VideoCompressPlugin {
  pick(options: { source: "gallery" | "camera"; maxSeconds?: number }): Promise<Picked>;
  remove(options: { path: string }): Promise<void>;
  addListener(event: "progress", fn: (data: { percent: number }) => void): Promise<PluginListenerHandle>;
}

const VideoCompress = registerPlugin<VideoCompressPlugin>("VideoCompress");

/** True on the Android app (an older APK or the browser has no plugin and keeps the normal file picker). */
export const canCompressVideo = () => Capacitor.getPlatform() === "android" && Capacitor.isPluginAvailable("VideoCompress");

export type PickedVideo =
  | { kind: "file"; file: File; originalSize: number; compressed: boolean }
  | { kind: "cancelled" }
  | { kind: "tooLong"; seconds: number };

/** Picks a video and shrinks it when it is larger than 15 MB. `onProgress` gets 0-100 while it shrinks. */
export async function pickVideo(
  source: "gallery" | "camera",
  maxSeconds: number | undefined,
  onProgress: (percent: number) => void,
): Promise<PickedVideo> {
  const listener = await VideoCompress.addListener("progress", (d) => onProgress(d.percent));
  try {
    const r = await VideoCompress.pick({ source, maxSeconds });
    if (r.cancelled || !r.path) return r.tooLong ? { kind: "tooLong", seconds: r.seconds ?? 0 } : { kind: "cancelled" };
    try {
      const res = await fetch(Capacitor.convertFileSrc(r.path));
      if (!res.ok) throw new Error("The prepared video could not be read.");
      const blob = await res.blob();
      const type = r.mimeType ?? "video/mp4";
      const ext = type.includes("webm") ? "webm" : type.includes("quicktime") ? "mov" : "mp4";
      const file = new File([blob], `video-${Date.now()}.${ext}`, { type });
      return { kind: "file", file, originalSize: r.originalSize ?? blob.size, compressed: !!r.compressed };
    } finally {
      void VideoCompress.remove({ path: r.path }).catch(() => undefined);
    }
  } finally {
    void listener.remove();
  }
}

/** "98 MB" / "7.4 MB". */
export const mb = (bytes: number) => {
  const v = bytes / 1024 / 1024;
  return `${v >= 10 ? Math.round(v) : v.toFixed(1)} MB`;
};
