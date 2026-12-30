-- Non Dedicated: every vehicle with a device, and its last trip, to find devices installed long ago that make no trips.
CREATE TABLE "NdInstalled" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "vehicleNo" TEXT NOT NULL,
    "deviceId" TEXT NOT NULL DEFAULT '',
    "fleet" TEXT,
    "installedOn" DATE,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "lastTripAt" TIMESTAMPTZ(3),
    "lastTripSite" TEXT,
    "tripsFrom" TIMESTAMPTZ(3),
    "tripsTo" TIMESTAMPTZ(3),
    "lastSeenAt" TIMESTAMPTZ(3),
    "seenCheckedAt" TIMESTAMPTZ(3),
    "decision" TEXT,
    "decidedBy" TEXT,
    "decidedAt" TIMESTAMPTZ(3),
    "quietUntil" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    CONSTRAINT "NdInstalled_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "NdInstalled_companyId_key_key" ON "NdInstalled"("companyId", "key");
CREATE INDEX "NdInstalled_companyId_isActive_decision_idx" ON "NdInstalled"("companyId", "isActive", "decision");
ALTER TABLE "NdInstalled" ADD CONSTRAINT "NdInstalled_companyId_fkey"
    FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "NdInstalled" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "NdInstalled"
    USING (app_bypass() OR "companyId" = app_company_id())
    WITH CHECK (app_bypass() OR "companyId" = app_company_id());
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "NdInstalled" TO fieldserve_app;

-- A device sent to removal because it makes no trips is not a permanent one: the offline check leaves it alone.
ALTER TABLE "NdFixedDevice" ADD COLUMN "permanent" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "NdFixedRule" ADD COLUMN "installedDays" INTEGER NOT NULL DEFAULT 30;