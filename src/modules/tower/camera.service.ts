import "server-only";
import type { z } from "zod";
import type { CurrentUser } from "@/lib/auth";
import { createDb, systemDb, tenantContext, type AppDb } from "@/lib/db";
import { chat, mainModelReady, type ContentPart } from "@/lib/ds/ai";
import { NotFoundError } from "@/lib/errors";
import { logger } from "@/lib/logger";
import { isPaused } from "@/lib/paused";
import { deleteStoredFile, readStoredFile, saveFile } from "@/lib/storage";
import { turns } from "@/lib/turns";
import { formatIn } from "@/lib/tz";
import { NOT_REMOVED } from "@/modules/ds/vehicles/vehicles.rules";
import { driveSenseLiveUrl } from "@/modules/nd/nd.drivesense";
import { pkTimeAgo, vehicleKey } from "@/modules/nd/nd.source";
import { CAMERA_PROMPT, pickShots, readAnswer, type CameraAnswer, type cameraReviewSchema, type Shot } from "./camera.rules";
import { admsShots, filesBase, frameOf, loadShot } from "./camera.source";
import { anyHetu, hetuOf, type Client } from "./live.source";

/**
 * The camera bot. From 07:00 every vehicle is looked at once a day, all clients side by side: one live picture of each
 * camera when it is online, and for a camera that gives none the pictures of its alerts of the last 24 hours. The AI says
 * if each camera points the right way. The bot changes nothing on a device; a person says if it was right.
 */

const HOUR = 3_600_000;
const ZONE = "Asia/Karachi";
const START_HOUR = 7;
/** One round. The worker starts a new one every ten minutes, so the day goes on where the last round stopped. */
const ROUND_MS = 9 * 60_000;
const AGAIN_MS = 3 * HOUR;
/** The AI does not answer: stop the round instead of failing every vehicle. */
const MAX_AI_FAILS = 3;
const LIVE_CHANNELS = [1, 2];
/** Opening a camera is mostly waiting, so a client has a few vehicles open at the same time. */
const AT_ONCE = 3;
/** For all clients together, so that many clients never flood Hetu and the AI. */
const AT_ONCE_ALL = 12;
/** Shared by all rounds: a slow one can still be busy when the next one starts. */
const turn = turns(AT_ONCE_ALL);
/** Pictures the AI gets at the same time. Few, so that a person who asks the Assistant does not wait behind the bot. */
const aiTurn = turns(4);

export type Look = (pictures: Buffer[]) => Promise<CameraAnswer | null>;
/** Pictures of drivers go to the main model only, never to a backup elsewhere. */
export const askAi: Look = async (pictures) => {
  const content: ContentPart[] = [
    { type: "text", text: `Pictures: ${pictures.length}` },
    ...pictures.map((p) => ({ type: "image_url" as const, image_url: { url: `data:image/jpeg;base64,${p.toString("base64")}` } })),
  ];
  const r = await aiTurn(() => chat([{ role: "system", content: CAMERA_PROMPT }, { role: "user", content }], undefined, "main", { mainOnly: true }));
  return readAnswer(typeof r.content === "string" ? r.content : "");
};

type Picture = { channel: number; at: Date; source: "ALERT" | "LIVE"; pictures: Buffer[] };
const pkDate = (s: string) => new Date(`${s.replace(" ", "T")}+05:00`);

async function alertPictures(shots: Shot[]): Promise<Picture[]> {
  const out: Picture[] = [];
  for (const [channel, list] of pickShots(shots)) {
    const pictures = (await Promise.all(list.map(loadShot))).filter((b): b is Buffer => !!b);
    if (pictures.length) out.push({ channel, at: pkDate(list[0].at), source: "ALERT", pictures });
  }
  return out;
}

export type VideoSource = (plate: string, channel: number) => Promise<string | null>;
/** Who is asked for a live video, in this order: DriveSense, then the Hetu of the client. */
export const videoSources = (client: Client): VideoSource[] => [driveSenseLiveUrl, async (plate, channel) => (await hetuOf(client)?.liveUrl(plate, channel)) ?? null];

/** The first source that really gives a picture. One that fails, has no video or gives an empty one is passed over. */
export async function firstLiveFrame(
  plate: string,
  channel: number,
  sources: VideoSource[],
  frame: (url: string) => Promise<Buffer | null> = (url) => frameOf(url, 2),
): Promise<Buffer | null> {
  for (const source of sources) {
    const url = await source(plate, channel).catch(() => null);
    const picture = url ? await frame(url).catch(() => null) : null;
    if (picture) return picture;
  }
  return null;
}

/** One picture of each live camera. This opens the video for a moment, as a person does, and keeps one frame. */
async function livePictures(plate: string, client: Client): Promise<Picture[]> {
  const all = await Promise.all(
    LIVE_CHANNELS.map(async (channel): Promise<Picture[]> => {
      const frame = await firstLiveFrame(plate, channel, videoSources(client));
      return frame ? [{ channel, at: new Date(), source: "LIVE", pictures: [frame] }] : [];
    }),
  );
  return all.flat();
}

/** Live pictures come from Hetu: DriveSense has no video call of its own. Without it the bot has only the pictures of the alerts. */
export const livePicturesReady = anyHetu;

/** What the bot needs and does not have yet, in words for the page. */
export function cameraBotMissing(): string[] {
  return [...(mainModelReady() ? [] : ["the AI model"]), ...(filesBase() ? [] : ["the Hetu API, for the live pictures"])];
}

async function store(db: AppDb, companyId: string, vehicleId: string, p: Picture, a: CameraAnswer) {
  const had = await db.cameraCheck.findFirst({ where: { vehicleId, channel: p.channel } });
  const file = await saveFile(companyId, new File([new Uint8Array(p.pictures[0])], "camera.jpg", { type: "image/jpeg" }), { compress: false });
  const same = had?.state === a.state;
  const now = new Date();
  const data = {
    view: a.view,
    state: a.state,
    reason: a.reason,
    source: p.source,
    takenAt: p.at,
    checkedAt: now,
    picture: file.key,
    // A new state is a new finding: what a person said about the old one no longer counts.
    ...(!same && { since: now, review: null, reviewedAt: null, reviewedByName: null }),
  };
  await db.cameraCheck.upsert({
    where: { vehicleId_channel: { vehicleId, channel: p.channel } },
    create: { companyId, vehicleId, channel: p.channel, ...data, since: now },
    update: data,
  });
  if (had?.picture) await deleteStoredFile(had.picture);
}

export type CameraDeps = { look: Look; shots: (since: string) => Promise<Map<string, Shot[]>>; alert: typeof alertPictures; live: typeof livePictures; livePaused?: () => Promise<boolean> };
const REAL: CameraDeps = { look: askAi, shots: admsShots, alert: alertPictures, live: livePictures, livePaused: () => isPaused("bot-live") };

let listed: { at: number; shots: Map<string, Shot[]> } | null = null;

/** One round of the bot (worker). Returns how many vehicles were looked at. */
export async function runCameraBot(now = new Date(), deps: CameraDeps = REAL, onlyCompany?: string): Promise<number> {
  if (deps === REAL && cameraBotMissing().length) return 0;
  if (Number(formatIn(now, ZONE, "H")) < START_HOUR) return 0;
  const today = formatIn(now, ZONE, "yyyy-MM-dd");
  const end = Date.now() + ROUND_MS;
  const waiting = await systemDb("daily camera check").vehicle.findMany({
    where: {
      companyId: onlyCompany,
      ...NOT_REMOVED,
      plate: { not: "" },
      company: { isActive: true, deletedAt: null },
      customer: { isActive: true, deletedAt: null },
      tower: {
        is: {
          outAt: null,
          AND: [
            { OR: [{ cameraDay: null }, { cameraDay: { not: today } }] },
            { OR: [{ cameraTriedAt: null }, { cameraTriedAt: { lt: new Date(now.getTime() - AGAIN_MS) } }] },
          ],
        },
      },
    },
    select: { id: true, plate: true, companyId: true, customerId: true, customer: { select: { id: true, legacyId: true } }, tower: { select: { cameraTriedAt: true, lastSeenAt: true } } },
    orderBy: { id: "asc" },
  });
  if (!waiting.length) return 0;

  // One question to each database every three hours, not every round.
  if (deps !== REAL || !listed || Date.now() - listed.at > AGAIN_MS) listed = { at: Date.now(), shots: await deps.shots(pkTimeAgo(24 * 60)) };
  const { shots } = listed;
  const clients = new Map<string, typeof waiting>();
  for (const v of waiting) clients.set(`${v.companyId}:${v.customerId}`, [...(clients.get(`${v.companyId}:${v.customerId}`) ?? []), v]);

  let done = 0;
  let fails = 0;
  const one = async (v: (typeof waiting)[number]) => {
    const db = createDb(tenantContext(v.companyId, null));
    // Taken first, so that two workers never look at the same vehicle.
    const mine = await db.towerVehicle.updateMany({ where: { vehicleId: v.id, cameraTriedAt: v.tower!.cameraTriedAt }, data: { cameraTriedAt: now } });
    if (!mine.count) return;
    const listedShots = shots.get(vehicleKey(v.plate)) ?? [];
    const online = !!v.tower!.lastSeenAt && now.getTime() - v.tower!.lastSeenAt.getTime() < 2 * HOUR;
    const paused = online && !!(await deps.livePaused?.());
    const live = online && !paused ? await deps.live(v.plate, v.customer) : [];
    // Channel 0 is an alert that does not say which camera: only of use when no camera was seen live.
    const rest = listedShots.filter((s) => !live.length || (s.channel && !live.some((p) => p.channel === s.channel)));
    const pictures = [...live, ...(rest.length ? await deps.alert(rest) : [])];
    let looked = 0;
    let failed = false;
    for (const p of pictures) {
      try {
        const a = await deps.look(p.pictures);
        fails = 0;
        if (!a) continue;
        await store(db, v.companyId, v.id, p, a);
        looked++;
      } catch (err) {
        failed = true;
        fails++;
        logger.warn({ err: String(err) }, "camera.look_failed");
      }
    }
    if (looked) done++;
    await db.towerVehicle.updateMany({
      where: { vehicleId: v.id },
      data: looked
        ? { cameraDay: today, cameraNote: null }
        : {
            cameraNote: failed
              ? "The AI did not answer."
              : pictures.length
                ? "The AI gave no clear answer."
                : paused
                  ? "Live pictures are paused in Settings, and no alert picture could be used."
                : online
                  ? "Online, but the cameras gave no picture."
                  : listedShots.length
                    ? "Offline, and the alert pictures could not be opened."
                    : "Offline: no picture in the last 24 hours.",
          },
    });
  };
  const goOn = () => Date.now() <= end && fails < MAX_AI_FAILS;
  // Every client has its own line, so a large client never makes a small one wait.
  await Promise.all(
    [...clients.values()].flatMap((list) => {
      let next = 0;
      return Array.from({ length: AT_ONCE }, async () => {
        while (next < list.length && goOn()) {
          const v = list[next++];
          // The time can be up, or the AI gone, while this one waited for its turn.
          await turn(async () => {
            if (goOn()) await one(v);
          }).catch((err) => logger.error({ err, vehicleId: v.id }, "camera.vehicle_failed"));
        }
      });
    }),
  );
  logger.info({ done, waiting: waiting.length, clients: clients.size }, "camera.round");
  return done;
}

export const cameraService = {
  async review(db: AppDb, user: CurrentUser, input: z.infer<typeof cameraReviewSchema>) {
    const c = await db.cameraCheck.findFirst({ where: { id: input.id } });
    if (!c) throw new NotFoundError("Camera check");
    await db.$withTx(async () => {
      await db.cameraCheck.update({ where: { id: c.id }, data: { review: input.review, reviewedAt: new Date(), reviewedByName: user.fullName } });
      await db.auditLog.create({
        data: { companyId: user.companyId, entityType: "CameraCheck", entityId: c.id, action: "UPDATE", before: { review: c.review }, after: { review: input.review }, userId: user.id },
      });
    });
  },

  async picture(db: AppDb, id: string): Promise<Buffer> {
    const c = await db.cameraCheck.findFirst({ where: { id }, select: { picture: true } });
    if (!c?.picture) throw new NotFoundError("Picture");
    return readStoredFile(c.picture);
  },
};
