-- Company settings: the office can hide the Connection photo of removals (nothing is deleted).
ALTER TABLE "Company" ADD COLUMN "hideRemovalConnectionPhoto" BOOLEAN NOT NULL DEFAULT false;
