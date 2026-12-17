-- Non Dedicated: editable vehicle test settings (one row per company).
CREATE TABLE "NdTestConfig" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "maxTries" INTEGER NOT NULL DEFAULT 3,
    "windowMinutes" INTEGER NOT NULL DEFAULT 60,
    "checks" JSONB NOT NULL DEFAULT '[]',
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    "updatedById" TEXT,
    CONSTRAINT "NdTestConfig_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "NdTestConfig_companyId_key" ON "NdTestConfig"("companyId");
ALTER TABLE "NdTestConfig" ADD CONSTRAINT "NdTestConfig_companyId_fkey"
    FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "NdTestConfig" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "NdTestConfig"
    USING (app_bypass() OR "companyId" = app_company_id())
    WITH CHECK (app_bypass() OR "companyId" = app_company_id());
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "NdTestConfig" TO fieldserve_app;
