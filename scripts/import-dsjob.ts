/**
 * Moves the DriveSense service portal's (ds-job, the UL portal) data into FSM. Runs as the database OWNER.
 *
 *   DSJOB_DATABASE_URL=postgresql://…/dsjob_import  (a restored ds-job dump; never ds-job's live database)
 *   DSJOB_UPLOAD_DIR=/path/to/ds-job/uploads         (optional: copies the files with the same keys)
 *
 *   pnpm dsjob:import                      dry run: what would be added or updated, clashes, rows not moved
 *   pnpm dsjob:import -- --write           does it
 *   pnpm dsjob:import -- --client ul       only some clients (repeat --client, or ul,al)
 *   pnpm dsjob:import -- --company <id>    FSM company that owns the rows (default: the only active company)
 *
 * Safe to run again: rows keep their ds-job id, so a second run only adds what is new and updates what changed.
 * Rows moved in are marked (importedAt) and show as "Old portal"; their photos are turned upright and given a preview, and
 * a second run never puts the sideways originals back.
 * Order matters: customers, users and devices first (other tables point at them).
 */
import "dotenv/config";
import { PrismaClient } from "@prisma/client";
import { Report, type Ctx } from "./dsjob/context";
import { importCore } from "./dsjob/core";
import { importRecords } from "./dsjob/records";
import { importBilling } from "./dsjob/billing";

function arg(name: string): string[] {
  const out: string[] = [];
  process.argv.forEach((a, i) => {
    if (a === `--${name}` && process.argv[i + 1]) out.push(...process.argv[i + 1].split(","));
  });
  return out.map((s) => s.trim()).filter(Boolean);
}

async function main() {
  const srcUrl = process.env.DSJOB_DATABASE_URL;
  if (!srcUrl) throw new Error("Set DSJOB_DATABASE_URL to the restored ds-job database.");
  if (srcUrl === process.env.DIRECT_DATABASE_URL || srcUrl === process.env.DATABASE_URL) throw new Error("DSJOB_DATABASE_URL must not be FSM's own database.");

  const src = new PrismaClient({ datasourceUrl: srcUrl });
  const dst = new PrismaClient({ datasourceUrl: process.env.DIRECT_DATABASE_URL });
  try {
    const wantedCompany = arg("company")[0];
    const companies = await dst.company.findMany({ where: { deletedAt: null, isActive: true }, select: { id: true, name: true } });
    const company = wantedCompany ? companies.find((c) => c.id === wantedCompany || c.name === wantedCompany) : companies.length === 1 ? companies[0] : undefined;
    if (!company) throw new Error(`Pick the FSM company with --company (id or name). Companies: ${companies.map((c) => `${c.name} (${c.id})`).join(", ")}`);

    const ctx: Ctx = {
      importedAt: new Date(),
      src,
      dst,
      companyId: company.id,
      write: process.argv.includes("--write"),
      onlyClients: arg("client"),
      report: new Report(),
      customers: new Map(),
      users: new Map(),
      devices: new Map(),
      srcUploadDir: process.env.DSJOB_UPLOAD_DIR || null,
      dstUploadDir: process.env.UPLOAD_DIR || "./uploads",
    };
    console.log(`${ctx.write ? "Importing" : "Dry run"} into ${company.name}${ctx.onlyClients.length ? `, clients ${ctx.onlyClients.join(", ")}` : ""}`);

    await importCore(ctx);
    await importRecords(ctx);
    await importBilling(ctx);

    ctx.report.print(ctx.write);
  } finally {
    await src.$disconnect();
    await dst.$disconnect();
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
