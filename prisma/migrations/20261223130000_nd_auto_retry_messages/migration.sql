-- ND test settings: post every automatic re-check in the chat, or only a pass or the last one.
ALTER TABLE "NdTestConfig" ADD COLUMN "autoRetryMessages" BOOLEAN NOT NULL DEFAULT true;
