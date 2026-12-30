-- Deleting is only for the company's Super Admin and the people they allow. Everybody starts without it: after this
-- migration run "pnpm super-admin <email>" once to choose the first Super Admin.
ALTER TABLE "User" ADD COLUMN "superAdmin" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "User" ADD COLUMN "canDelete" BOOLEAN NOT NULL DEFAULT false;
