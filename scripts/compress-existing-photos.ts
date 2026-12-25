/**
 * Turns every waiting photo upright, compresses it and makes its preview, now instead of on the worker's hourly round.
 * Safe to re-run: photos that are ready are skipped; missing files are looked for again.
 *   pnpm photos:compress
 * Runs as the database OWNER (DIRECT_DATABASE_URL), like the seed.
 */
import "dotenv/config";
import { PrismaClient } from "@prisma/client";
import { prepareAll } from "./dsjob/photos";

const prisma = new PrismaClient({ datasourceUrl: process.env.DIRECT_DATABASE_URL });

prepareAll(prisma, process.env.UPLOAD_DIR ?? "./uploads")
  .then((s) => console.log(`Photos ready: ${s.READY}, file missing: ${s.MISSING}, not readable: ${s.UNREADABLE}.`))
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
