/**
 * Dummy data for the Non Dedicated (ND) module, in the demo company (the company of admin@demo.local):
 *   - one gate staff account per plant: gate.skp@demo.local, gate.kbf@demo.local, gate.isb@demo.local
 *     (password: SEED_PASSWORD from .env, the same as the other demo accounts)
 *   - a few vehicle test entries and chat conversations, with the bot's answers.
 * Runs as the database OWNER (DIRECT_DATABASE_URL). Safe to run again: accounts are not duplicated, and the sample
 * entries and chats are only added when the company has no ND entries yet.
 *   npm run nd:seed
 */
import "dotenv/config";
import bcrypt from "bcryptjs";
import { Prisma, PrismaClient } from "@prisma/client";
import { BOT_NAME, runDummyTest, testReply } from "../src/modules/nd/nd.bot";
import { dummySource as ndSource } from "../src/modules/nd/nd.source";

const prisma = new PrismaClient({ datasourceUrl: process.env.DIRECT_DATABASE_URL });

const GATES = [
  { fullName: "Gate Staff SKP", email: "gate.skp@demo.local", ndSite: "SKP" },
  { fullName: "Gate Staff KBF", email: "gate.kbf@demo.local", ndSite: "KBF" },
  { fullName: "Gate Staff ISB/PSW", email: "gate.isb@demo.local", ndSite: "ISB/PSW" },
];

/** A gate asks for a vehicle; the bot tests it `tries` times (the gate says "dobara" in between). */
const STORIES: { site: string; vehicleNo: string; tries: number; minutesAgo: number; teamNote?: string }[] = [
  { site: "SKP", vehicleNo: "GLTE-512", tries: 1, minutesAgo: 240 },
  { site: "SKP", vehicleNo: "COR-2601", tries: 2, minutesAgo: 180 },
  { site: "SKP", vehicleNo: "JW-3541", tries: 3, minutesAgo: 120, teamNote: "JW-3541: we are calling the transporter about the camera angle." },
  { site: "SKP", vehicleNo: "LES-7788", tries: 1, minutesAgo: 30 },
  { site: "KBF", vehicleNo: "TLC-145", tries: 1, minutesAgo: 200 },
  { site: "KBF", vehicleNo: "MNA-902", tries: 1, minutesAgo: 45 },
  { site: "KBF", vehicleNo: "KHI-4410", tries: 2, minutesAgo: 90 },
  { site: "ISB/PSW", vehicleNo: "PSH-1207", tries: 1, minutesAgo: 60 },
  { site: "ISB/PSW", vehicleNo: "RIK-330", tries: 1, minutesAgo: 20 },
];

async function main() {
  const password = process.env.SEED_PASSWORD;
  if (!password) throw new Error("Set SEED_PASSWORD in .env");
  const admin = await prisma.user.findFirst({ where: { email: "admin@demo.local", deletedAt: null } });
  if (!admin?.companyId) throw new Error("The demo company (admin@demo.local) was not found. Run the main seed first.");
  const companyId = admin.companyId;
  const passwordHash = await bcrypt.hash(password, 11);

  const gateBySite = new Map<string, { id: string; fullName: string }>();
  for (const g of GATES) {
    const existing = await prisma.user.findFirst({ where: { companyId, email: g.email } });
    const user =
      existing ??
      (await prisma.user.create({
        data: { fullName: g.fullName, email: g.email, ndSites: [g.ndSite], companyId, role: "GATE_STAFF", passwordHash },
        select: { id: true, fullName: true },
      }));
    if (existing && !existing.ndSites.includes(g.ndSite))
      await prisma.user.update({ where: { id: existing.id }, data: { ndSites: [...existing.ndSites, g.ndSite] } });
    gateBySite.set(g.ndSite, { id: user.id, fullName: user.fullName });
    console.log(`${existing ? "exists " : "created"}  ${g.email} (${g.ndSite})`);
  }

  if ((await prisma.ndEntry.count({ where: { companyId } })) > 0) {
    console.log("ND entries already exist: sample entries and chats skipped.");
    return;
  }

  for (const s of STORIES) {
    const gate = gateBySite.get(s.site)!;
    const vehicle = await ndSource.vehicle(s.vehicleNo);
    let at = new Date(Date.now() - s.minutesAgo * 60_000);
    const next = (minutes: number) => (at = new Date(at.getTime() + minutes * 60_000));
    const entry = await prisma.ndEntry.create({
      data: {
        companyId,
        site: s.site,
        vehicleNo: s.vehicleNo,
        transporter: vehicle?.transporter ?? null,
        deviceId: vehicle?.deviceId ?? null,
        note: "Sample entry (dummy data)",
        createdAt: at,
        createdById: gate.id,
      },
    });
    const say = (authorKind: string, authorName: string, body: string, createdById: string | null) =>
      prisma.ndMessage.create({
        data: { companyId, site: s.site, authorKind, authorName, body, entryId: entry.id, createdAt: at, createdById },
      });
    await say("GATE", gate.fullName, `${s.vehicleNo} alerts`, gate.id);
    let outcome = runDummyTest(vehicle, 1);
    for (let attempt = 1; attempt <= s.tries; attempt++) {
      if (attempt > 1) {
        next(12);
        await say("GATE", gate.fullName, `${s.vehicleNo} dobara`, gate.id);
      }
      outcome = runDummyTest(vehicle, attempt);
      next(attempt === 1 ? 8 : 3);
      await say("BOT", BOT_NAME, testReply(s.vehicleNo, outcome, attempt), null);
    }
    await prisma.ndEntry.update({
      where: { id: entry.id },
      data: {
        testStatus: outcome.status,
        checks: outcome.checks as unknown as Prisma.InputJsonValue,
        result: outcome.result,
        attempts: s.tries,
        testedAt: at,
      },
    });
    if (s.teamNote) {
      next(5);
      await say("TEAM", admin.fullName, s.teamNote, admin.id);
    }
    console.log(`entry    ${s.site} ${s.vehicleNo}: ${outcome.status} after ${s.tries} ${s.tries === 1 ? "try" : "tries"}`);
  }
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
