/**
 * Chooses a company's Super Admin: the person who may delete anything and who decides, on the Users page, who else
 * may delete. Needed once after the update; later a Super Admin can add another one on the Users page.
 *
 *   pnpm super-admin                      lists the Admins and who is Super Admin now
 *   pnpm super-admin someone@company.com  makes that Admin the Super Admin
 *
 * Runs as the database OWNER (DIRECT_DATABASE_URL), like the seed.
 */
import "dotenv/config";
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient({ datasourceUrl: process.env.DIRECT_DATABASE_URL });

async function main() {
  const email = process.argv[2]?.trim().toLowerCase();
  const admins = await prisma.user.findMany({
    where: { role: "ADMIN", customRoleId: null, isActive: true, deletedAt: null },
    select: { id: true, email: true, fullName: true, superAdmin: true, company: { select: { name: true } } },
    orderBy: { createdAt: "asc" },
  });
  if (!email) {
    for (const a of admins)
      console.log(`${a.superAdmin ? "SUPER ADMIN" : "admin      "}  ${a.email}  ${a.fullName}  (${a.company?.name})`);
    console.log("\nTo choose one: pnpm super-admin <email>");
    return;
  }
  const found = admins.filter((a) => a.email.toLowerCase() === email);
  if (found.length === 0) {
    throw new Error(`${email} is not an active Admin (with the built-in Admin role). Run it without an email to see the list.`);
  }
  await prisma.user.updateMany({ where: { id: { in: found.map((a) => a.id) } }, data: { superAdmin: true } });
  for (const a of found) console.log(`${a.fullName} (${a.email}) is now Super Admin of ${a.company?.name}.`);
}

main()
  .catch((err) => {
    console.error("super-admin failed:", err instanceof Error ? err.message : err);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
