-- Gate staff can use more than one Non Dedicated plant: the single plant becomes a list (the old plant is kept).
ALTER TABLE "User" ADD COLUMN "ndSites" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
UPDATE "User" SET "ndSites" = ARRAY["ndSite"] WHERE "ndSite" IS NOT NULL AND "ndSite" <> '';
ALTER TABLE "User" DROP COLUMN "ndSite";
