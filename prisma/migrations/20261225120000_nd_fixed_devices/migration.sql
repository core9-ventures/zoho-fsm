-- Non Dedicated: permanent devices, the redo and removal tasks the bot opens for them, and its limits.
CREATE TABLE "NdFixedDevice" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "vehicleNo" TEXT NOT NULL DEFAULT '',
    "deviceId" TEXT NOT NULL DEFAULT '',
    "key" TEXT NOT NULL,
    "site" TEXT,
    "transporter" TEXT,
    "installedOn" DATE,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "stage" TEXT NOT NULL DEFAULT 'WAITING',
    "lastSeenAt" TIMESTAMPTZ(3),
    "liveDeviceId" TEXT,
    "checkedAt" TIMESTAMPTZ(3),
    "checkError" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" TEXT,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    CONSTRAINT "NdFixedDevice_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "NdFixedDevice_companyId_key_key" ON "NdFixedDevice"("companyId", "key");
CREATE INDEX "NdFixedDevice_companyId_isActive_stage_idx" ON "NdFixedDevice"("companyId", "isActive", "stage");

CREATE TABLE "NdDeviceTask" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "deviceRefId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "offlineDays" INTEGER NOT NULL,
    "note" TEXT,
    "byName" TEXT,
    "openedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "closedAt" TIMESTAMPTZ(3),
    "closeReason" TEXT,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    CONSTRAINT "NdDeviceTask_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "NdDeviceTask_companyId_kind_closedAt_idx" ON "NdDeviceTask"("companyId", "kind", "closedAt");
CREATE INDEX "NdDeviceTask_deviceRefId_idx" ON "NdDeviceTask"("deviceRefId");
-- One open task per device, even when two checks run at the same moment.
CREATE UNIQUE INDEX "NdDeviceTask_one_open" ON "NdDeviceTask"("deviceRefId") WHERE "closedAt" IS NULL;
ALTER TABLE "NdDeviceTask" ADD CONSTRAINT "NdDeviceTask_deviceRefId_fkey"
    FOREIGN KEY ("deviceRefId") REFERENCES "NdFixedDevice"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "NdFixedRule" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "redoDays" INTEGER NOT NULL DEFAULT 10,
    "removalDays" INTEGER NOT NULL DEFAULT 30,
    "redoUserIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "removalUserIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    "updatedById" TEXT,
    CONSTRAINT "NdFixedRule_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "NdFixedRule_companyId_key" ON "NdFixedRule"("companyId");
ALTER TABLE "NdFixedDevice" ADD CONSTRAINT "NdFixedDevice_companyId_fkey"
    FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "NdFixedDevice" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "NdFixedDevice"
    USING (app_bypass() OR "companyId" = app_company_id())
    WITH CHECK (app_bypass() OR "companyId" = app_company_id());
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "NdFixedDevice" TO fieldserve_app;
ALTER TABLE "NdDeviceTask" ADD CONSTRAINT "NdDeviceTask_companyId_fkey"
    FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "NdDeviceTask" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "NdDeviceTask"
    USING (app_bypass() OR "companyId" = app_company_id())
    WITH CHECK (app_bypass() OR "companyId" = app_company_id());
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "NdDeviceTask" TO fieldserve_app;
ALTER TABLE "NdFixedRule" ADD CONSTRAINT "NdFixedRule_companyId_fkey"
    FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "NdFixedRule" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "NdFixedRule"
    USING (app_bypass() OR "companyId" = app_company_id())
    WITH CHECK (app_bypass() OR "companyId" = app_company_id());
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "NdFixedRule" TO fieldserve_app;
