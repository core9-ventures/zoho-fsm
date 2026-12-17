-- Non Dedicated (ND): gate staff role, vehicle test entries and the per-plant chat.
ALTER TYPE "Role" ADD VALUE IF NOT EXISTS 'GATE_STAFF';
ALTER TABLE "User" ADD COLUMN "ndSite" TEXT;

CREATE TABLE "NdEntry" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "site" TEXT NOT NULL,
    "vehicleNo" TEXT NOT NULL,
    "transporter" TEXT,
    "deviceId" TEXT,
    "note" TEXT,
    "testStatus" TEXT NOT NULL DEFAULT 'WAITING',
    "checks" JSONB NOT NULL DEFAULT '[]',
    "result" TEXT,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "testedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" TEXT,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    "updatedById" TEXT,
    "deletedAt" TIMESTAMPTZ(3),
    CONSTRAINT "NdEntry_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "NdEntry_companyId_site_createdAt_idx" ON "NdEntry"("companyId", "site", "createdAt");
ALTER TABLE "NdEntry" ADD CONSTRAINT "NdEntry_companyId_fkey"
    FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "NdMessage" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "site" TEXT NOT NULL,
    "authorKind" TEXT NOT NULL,
    "authorName" TEXT NOT NULL,
    "body" TEXT NOT NULL DEFAULT '',
    "entryId" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" TEXT,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    "updatedById" TEXT,
    "deletedAt" TIMESTAMPTZ(3),
    CONSTRAINT "NdMessage_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "NdMessage_companyId_site_createdAt_idx" ON "NdMessage"("companyId", "site", "createdAt");
ALTER TABLE "NdMessage" ADD CONSTRAINT "NdMessage_companyId_fkey"
    FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "NdEntry" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "NdEntry"
    USING (app_bypass() OR "companyId" = app_company_id())
    WITH CHECK (app_bypass() OR "companyId" = app_company_id());
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "NdEntry" TO fieldserve_app;

ALTER TABLE "NdMessage" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "NdMessage"
    USING (app_bypass() OR "companyId" = app_company_id())
    WITH CHECK (app_bypass() OR "companyId" = app_company_id());
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "NdMessage" TO fieldserve_app;
