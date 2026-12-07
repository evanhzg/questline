-- AI runner (0.9): an AiRun row is both the ledger entry and the queue entry.
-- The new enum values are only added here, never used, so this is safe inside one transaction.
ALTER TYPE "AiOutcome" ADD VALUE 'QUEUED';
ALTER TYPE "AiOutcome" ADD VALUE 'AWAITING_APPROVAL';
ALTER TYPE "AiOutcome" ADD VALUE 'RUNNING';
ALTER TYPE "AiOutcome" ADD VALUE 'CANCELLED';

ALTER TABLE "AiRun"
  ADD COLUMN "priority" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "input" JSONB NOT NULL DEFAULT '{}',
  ADD COLUMN "mode" TEXT,
  ADD COLUMN "note" TEXT,
  ADD COLUMN "notBefore" TIMESTAMP(3),
  ADD COLUMN "approvedAt" TIMESTAMP(3),
  ADD COLUMN "attempts" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "cacheReadTokens" INTEGER,
  ADD COLUMN "cacheWriteTokens" INTEGER,
  ADD COLUMN "numTurns" INTEGER,
  ADD COLUMN "toolCalls" INTEGER,
  ADD COLUMN "fiveHourPctBefore" DOUBLE PRECISION,
  ADD COLUMN "fiveHourPctAfter" DOUBLE PRECISION,
  ADD COLUMN "result" JSONB,
  ADD COLUMN "error" TEXT,
  ADD COLUMN "queuedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  ADD COLUMN "finishedAt" TIMESTAMP(3);

-- startedAt used to be filled in at creation. It now means when the run actually started.
UPDATE "AiRun" SET "queuedAt" = "startedAt";
ALTER TABLE "AiRun" ALTER COLUMN "startedAt" DROP NOT NULL, ALTER COLUMN "startedAt" DROP DEFAULT;

DROP INDEX "AiRun_accountId_startedAt_idx";
CREATE INDEX "AiRun_accountId_queuedAt_idx" ON "AiRun"("accountId", "queuedAt");
CREATE INDEX "AiRun_accountId_outcome_priority_idx" ON "AiRun"("accountId", "outcome", "priority");
