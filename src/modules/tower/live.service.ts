import "server-only";
import type { CurrentUser } from "@/lib/auth";
import type { AppDb } from "@/lib/db";
import { AppError, TooManyRequestsError } from "@/lib/errors";
import { logger } from "@/lib/logger";
import { isPaused } from "@/lib/paused";
import { HetuError } from "@/modules/nd/nd.hetu";
import type { VideoSource } from "./camera.service";
import { LIVE_CAMERAS, LIVE_FOR_ALL, LIVE_MINUTES, LIVE_PER_USER } from "./live.rules";
import { hetuOf, type Client } from "./live.source";
import { followed } from "./tower.service";

/**
 * Live video of one camera, passed on from Hetu to the browser piece by piece. An open video uses the SIM data of the
 * vehicle, so whatever ends it (the person leaves, the camera stops, the time is up, an error) ends it at Hetu too.
 */

export type LiveDeps = {
  /** Who gives the address of a video of this client's vehicles, or null when nobody is connected. */
  source: (client: Client) => VideoSource | null;
  /** Is live video paused in Settings? */
  paused?: () => Promise<boolean>;
  open: (url: string, signal: AbortSignal) => Promise<Response>;
  /** How long to wait for the first bytes, and how long a video may run. */
  firstMs: number;
  limitMs: number;
};
const REAL: LiveDeps = {
  source: (client) => hetuOf(client)?.liveUrl ?? null,
  paused: () => isPaused("live-video"),
  // "internal" keeps Next.js out of it: in development its own fetch keeps a copy of every answer, and this one has no end.
  open: (url, signal) => fetch(url, { signal, cache: "no-store", next: { internal: true } } as RequestInit),
  firstMs: 15_000,
  limitMs: LIVE_MINUTES * 60_000,
};

const offline = () => new AppError("This vehicle is offline now, so it cannot send video.", 502, "LIVE_OFFLINE");
const noAddress = () => new AppError("Hetu did not open this video. If this happens on every vehicle, press Test in Settings, Connections.", 502, "LIVE_NO_ADDRESS");
const noVideo = () => new AppError("This camera is not giving a video. The vehicle is offline or has no camera there.", 504, "LIVE_NO_VIDEO");
const closed = () => new AppError("The video was closed.", 499, "LIVE_CLOSED");

/** Open videos per user. Counted in the memory of this web process only, which is enough while there is one. */
const openNow = new Map<string, number>();

function takeSlot(userId: string): () => void {
  const mine = openNow.get(userId) ?? 0;
  if (mine >= LIVE_PER_USER) throw new TooManyRequestsError(`You already have ${LIVE_PER_USER} live videos open. Close one and try again.`);
  if ([...openNow.values()].reduce((a, b) => a + b, 0) >= LIVE_FOR_ALL)
    throw new TooManyRequestsError("Too many live videos are open right now. Try again in a few minutes.");
  openNow.set(userId, mine + 1);
  return () => {
    const left = openNow.get(userId)! - 1;
    if (left) openNow.set(userId, left);
    else openNow.delete(userId);
  };
}

/** Opens the video and waits for its first bytes, so that a camera without a video gives an error and not an empty stream. */
export async function openLiveVideo(
  db: AppDb,
  user: CurrentUser,
  vehicleId: string,
  channel: number,
  request: AbortSignal,
  deps: LiveDeps = REAL,
): Promise<ReadableStream<Uint8Array>> {
  const v = await followed(db, user, vehicleId);
  if (await deps.paused?.()) throw new AppError("Live video is paused in Settings, Live functions.", 503, "LIVE_PAUSED");
  const client = await db.customer.findFirst({ where: { id: v.customerId }, select: { id: true, legacyId: true } });
  const source = client && deps.source(client);
  if (!source) throw new AppError("Live video needs the Hetu connection of this client, and it is not set up yet.", 503, "LIVE_NOT_CONNECTED");
  if (request.aborted) throw closed();

  const free = takeSlot(user.id);
  // Every way to end goes through this one signal: it stops Hetu, the timer and the listener, and frees the slot once.
  const stop = new AbortController();
  const leave = () => stop.abort(closed());
  let asking = true;
  let timer = setTimeout(() => stop.abort(asking ? noAddress() : noVideo()), deps.firstMs);
  request.addEventListener("abort", leave);
  const stopped = new Promise<never>((_, reject) =>
    stop.signal.addEventListener("abort", () => {
      clearTimeout(timer);
      request.removeEventListener("abort", leave);
      free();
      reject(stop.signal.reason);
    }),
  );
  stopped.catch(() => {});
  const orStopped = <T>(p: Promise<T>) => Promise.race([p, stopped]);

  try {
    const url = await orStopped(source(v.plate.trim(), channel).catch((err) => {
        if (err instanceof HetuError && err.offline) throw offline();
        logger.warn({ err: String(err), vehicleId: v.id }, "live.no_address");
        return null;
      }));
    if (!url || !/^https?:\/\//i.test(url)) throw noAddress();
    asking = false;
    const res = await orStopped(deps.open(url, stop.signal).catch(() => null));
    if (!res?.ok || !res.body) throw noVideo();
    const reader = res.body.getReader();
    const read = () => orStopped(reader.read());
    let first: Uint8Array | null = null;
    while (!first?.length) {
      const r = await read().catch(() => null);
      if (!r || r.done) throw noVideo();
      first = r.value;
    }
    const camera = LIVE_CAMERAS.find((c) => c.channel === channel)?.label ?? String(channel);
    await orStopped(
      db.auditLog.create({
        data: { companyId: user.companyId, entityType: "TowerVehicle", entityId: v.id, action: "VIEW", after: { liveVideo: camera }, userId: user.id },
      }),
    );

    clearTimeout(timer);
    timer = setTimeout(leave, deps.limitMs);
    let over = false;
    return new ReadableStream<Uint8Array>(
      {
        start(out) {
          stop.signal.addEventListener("abort", () => {
            if (!over) out.close();
            over = true;
          });
        },
        // Asked for one piece at a time, only when the browser has taken the last one: nothing piles up here.
        async pull(out) {
          const r = first ? { done: false as const, value: first } : await read().catch(() => null);
          first = null;
          if (over) return;
          if (!r || r.done) leave();
          else out.enqueue(r.value);
        },
        cancel() {
          over = true;
          leave();
        },
      },
      { highWaterMark: 0 },
    );
  } catch (err) {
    // The reason it was stopped says more than the error that came out of it.
    const reason = stop.signal.aborted ? stop.signal.reason : err;
    leave();
    throw reason;
  }
}
