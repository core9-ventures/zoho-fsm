-- IMEI on an installation record (required for a new installation by the forms, optional for the others).
ALTER TABLE "Installation" ADD COLUMN "imei" TEXT;

-- Device stock: devices the office uploaded, used by the new-installation form to fill SIM, type and IMEI.
CREATE TABLE "Device" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "deviceId" TEXT NOT NULL,
    "simNo" TEXT NOT NULL,
    "deviceType" TEXT NOT NULL,
    "imei" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'FREE',
    "installationId" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" TEXT,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    "updatedById" TEXT,
    "deletedAt" TIMESTAMPTZ(3),

    CONSTRAINT "Device_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "Device_companyId_deviceId_idx" ON "Device"("companyId", "deviceId");
CREATE INDEX "Device_companyId_simNo_idx" ON "Device"("companyId", "simNo");
CREATE INDEX "Device_companyId_imei_idx" ON "Device"("companyId", "imei");
CREATE INDEX "Device_companyId_status_idx" ON "Device"("companyId", "status");
ALTER TABLE "Device" ADD CONSTRAINT "Device_companyId_fkey"
    FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "Device" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "Device"
    USING (app_bypass() OR "companyId" = app_company_id())
    WITH CHECK (app_bypass() OR "companyId" = app_company_id());
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "Device" TO fieldserve_app;
