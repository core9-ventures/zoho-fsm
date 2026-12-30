-- A technician asks to change a picture of a finished record; an admin approves or refuses it.
CREATE TABLE "PhotoChange" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "entityType" TEXT NOT NULL,
    "entityId" TEXT NOT NULL,
    "attachmentId" TEXT NOT NULL,
    "newAttachmentId" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "note" TEXT,
    "requestedById" TEXT NOT NULL,
    "requestedBy" TEXT NOT NULL,
    "decidedBy" TEXT,
    "decidedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    CONSTRAINT "PhotoChange_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "PhotoChange_companyId_status_createdAt_idx" ON "PhotoChange"("companyId", "status", "createdAt");
CREATE INDEX "PhotoChange_companyId_entityType_entityId_idx" ON "PhotoChange"("companyId", "entityType", "entityId");
-- One open request per picture, even when the button is pressed twice.
CREATE UNIQUE INDEX "PhotoChange_one_open" ON "PhotoChange"("attachmentId") WHERE "status" = 'PENDING';

-- Attendance: the places a technician may work at, who works where, who is free of the location check, and the entries.
CREATE TABLE "WorkPlace" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "latitude" DECIMAL(9,6) NOT NULL,
    "longitude" DECIMAL(9,6) NOT NULL,
    "radiusM" INTEGER NOT NULL DEFAULT 200,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    CONSTRAINT "WorkPlace_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "WorkPlace_companyId_isActive_idx" ON "WorkPlace"("companyId", "isActive");

CREATE TABLE "WorkPlaceAssignment" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "placeId" TEXT NOT NULL,
    "technicianId" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "WorkPlaceAssignment_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "WorkPlaceAssignment_placeId_technicianId_key" ON "WorkPlaceAssignment"("placeId", "technicianId");
CREATE INDEX "WorkPlaceAssignment_companyId_technicianId_idx" ON "WorkPlaceAssignment"("companyId", "technicianId");
ALTER TABLE "WorkPlaceAssignment" ADD CONSTRAINT "WorkPlaceAssignment_placeId_fkey"
    FOREIGN KEY ("placeId") REFERENCES "WorkPlace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "WorkPlaceAssignment" ADD CONSTRAINT "WorkPlaceAssignment_technicianId_fkey"
    FOREIGN KEY ("technicianId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "AttendanceRule" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "technicianId" TEXT NOT NULL,
    "fenceOff" BOOLEAN NOT NULL DEFAULT false,
    "offUntil" DATE,
    "reason" TEXT,
    "setBy" TEXT,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    CONSTRAINT "AttendanceRule_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "AttendanceRule_technicianId_key" ON "AttendanceRule"("technicianId");
CREATE INDEX "AttendanceRule_companyId_idx" ON "AttendanceRule"("companyId");
ALTER TABLE "AttendanceRule" ADD CONSTRAINT "AttendanceRule_technicianId_fkey"
    FOREIGN KEY ("technicianId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "Attendance" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "technicianId" TEXT NOT NULL,
    "day" DATE NOT NULL,
    "placeId" TEXT,
    "workOrderId" TEXT,
    "placeName" TEXT NOT NULL,
    "siteLat" DECIMAL(9,6),
    "siteLng" DECIMAL(9,6),
    "radiusM" INTEGER,
    "fence" TEXT NOT NULL,
    "startAt" TIMESTAMPTZ(3) NOT NULL,
    "startLat" DECIMAL(9,6),
    "startLng" DECIMAL(9,6),
    "startAccuracy" INTEGER,
    "startDistanceM" INTEGER,
    "startPhotoId" TEXT,
    "endAt" TIMESTAMPTZ(3),
    "endLat" DECIMAL(9,6),
    "endLng" DECIMAL(9,6),
    "endAccuracy" INTEGER,
    "endDistanceM" INTEGER,
    "endPhotoId" TEXT,
    "endedBy" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    CONSTRAINT "Attendance_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "Attendance_companyId_day_idx" ON "Attendance"("companyId", "day");
CREATE INDEX "Attendance_technicianId_startAt_idx" ON "Attendance"("technicianId", "startAt" DESC);
-- A technician is at one place at a time.
CREATE UNIQUE INDEX "Attendance_one_open" ON "Attendance"("technicianId") WHERE "endAt" IS NULL;
ALTER TABLE "Attendance" ADD CONSTRAINT "Attendance_technicianId_fkey"
    FOREIGN KEY ("technicianId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "PhotoChange" ADD CONSTRAINT "PhotoChange_companyId_fkey"
    FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "PhotoChange" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "PhotoChange"
    USING (app_bypass() OR "companyId" = app_company_id())
    WITH CHECK (app_bypass() OR "companyId" = app_company_id());
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "PhotoChange" TO fieldserve_app;

ALTER TABLE "WorkPlace" ADD CONSTRAINT "WorkPlace_companyId_fkey"
    FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "WorkPlace" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "WorkPlace"
    USING (app_bypass() OR "companyId" = app_company_id())
    WITH CHECK (app_bypass() OR "companyId" = app_company_id());
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "WorkPlace" TO fieldserve_app;

ALTER TABLE "WorkPlaceAssignment" ADD CONSTRAINT "WorkPlaceAssignment_companyId_fkey"
    FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "WorkPlaceAssignment" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "WorkPlaceAssignment"
    USING (app_bypass() OR "companyId" = app_company_id())
    WITH CHECK (app_bypass() OR "companyId" = app_company_id());
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "WorkPlaceAssignment" TO fieldserve_app;

ALTER TABLE "AttendanceRule" ADD CONSTRAINT "AttendanceRule_companyId_fkey"
    FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "AttendanceRule" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "AttendanceRule"
    USING (app_bypass() OR "companyId" = app_company_id())
    WITH CHECK (app_bypass() OR "companyId" = app_company_id());
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "AttendanceRule" TO fieldserve_app;

ALTER TABLE "Attendance" ADD CONSTRAINT "Attendance_companyId_fkey"
    FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Attendance" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "Attendance"
    USING (app_bypass() OR "companyId" = app_company_id())
    WITH CHECK (app_bypass() OR "companyId" = app_company_id());
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "Attendance" TO fieldserve_app;
