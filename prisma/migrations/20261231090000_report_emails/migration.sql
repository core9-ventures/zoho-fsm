-- Reports sent by email on chosen days (Settings, Scheduled emails). Each one is about one client.
CREATE TABLE "ReportEmail" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "report" TEXT NOT NULL DEFAULT 'HEALTH',
    "recipients" TEXT[] NOT NULL,
    "days" INTEGER[] NOT NULL,
    "time" TEXT NOT NULL,
    "withFile" BOOLEAN NOT NULL DEFAULT true,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "sentOn" TEXT,
    "triedOn" TEXT,
    "tries" INTEGER NOT NULL DEFAULT 0,
    "lastAt" TIMESTAMPTZ(3),
    "lastOk" BOOLEAN,
    "lastNote" TEXT,
    "byName" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    CONSTRAINT "ReportEmail_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "ReportEmail_companyId_idx" ON "ReportEmail"("companyId");
ALTER TABLE "ReportEmail" ADD CONSTRAINT "ReportEmail_companyId_fkey"
    FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ReportEmail" ADD CONSTRAINT "ReportEmail_customerId_fkey"
    FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ReportEmail" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "ReportEmail"
    USING (app_bypass() OR "companyId" = app_company_id())
    WITH CHECK (app_bypass() OR "companyId" = app_company_id());
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "ReportEmail" TO fieldserve_app;
