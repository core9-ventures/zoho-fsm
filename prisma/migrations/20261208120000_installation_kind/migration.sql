-- Installation records now have a kind: INSTALLATION (all existing rows), UNINSTALLATION or TAMPERING.
ALTER TABLE "Installation" ADD COLUMN "kind" TEXT NOT NULL DEFAULT 'INSTALLATION';
CREATE INDEX "Installation_companyId_kind_idx" ON "Installation"("companyId", "kind");
