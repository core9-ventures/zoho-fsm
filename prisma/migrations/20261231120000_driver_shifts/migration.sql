-- Driver shifts on Primary vehicles: one row per stretch of driving without a stop. No driver name and no place.
CREATE TABLE "DriveStretch" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "vehicleId" TEXT NOT NULL,
    "startAt" TIMESTAMPTZ(3) NOT NULL,
    "endAt" TIMESTAMPTZ(3) NOT NULL,
    "minutes" INTEGER NOT NULL,
    "picture" TEXT,
    "pictureAt" TIMESTAMPTZ(3),
    "source" TEXT,
    "people" INTEGER,
    "change" TEXT,
    "note" TEXT,
    "triedAt" TIMESTAMPTZ(3),
    "checkedAt" TIMESTAMPTZ(3),
    "reviewedAt" TIMESTAMPTZ(3),
    "reviewedByName" TEXT,
    CONSTRAINT "DriveStretch_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "DriveStretch_vehicleId_startAt_key" ON "DriveStretch"("vehicleId", "startAt");
CREATE INDEX "DriveStretch_companyId_startAt_idx" ON "DriveStretch"("companyId", "startAt");
ALTER TABLE "DriveStretch" ADD CONSTRAINT "DriveStretch_companyId_fkey"
    FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "DriveStretch" ADD CONSTRAINT "DriveStretch_vehicleId_fkey"
    FOREIGN KEY ("vehicleId") REFERENCES "Vehicle"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "DriveStretch" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "DriveStretch"
    USING (app_bypass() OR "companyId" = app_company_id())
    WITH CHECK (app_bypass() OR "companyId" = app_company_id());
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "DriveStretch" TO fieldserve_app;

-- Up to when the positions were read for the driver shifts.
ALTER TABLE "TowerVehicle" ADD COLUMN "shiftReadTo" TIMESTAMPTZ(3);