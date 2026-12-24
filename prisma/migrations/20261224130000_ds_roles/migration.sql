-- DriveSense service (ds-job) roles: these people open only the /ds pages.
ALTER TYPE "Role" ADD VALUE IF NOT EXISTS 'MASTER_ADMIN';
ALTER TYPE "Role" ADD VALUE IF NOT EXISTS 'STANDARD_USER';
ALTER TYPE "Role" ADD VALUE IF NOT EXISTS 'VIEWER';
