-- 4.3: an approval can take the cheaper option, so the run keeps that choice until the runner takes it.
-- The budget shares, limits and the jobs that ask first live in "Account"."ai" (0013); AiRun's row-level
-- security already keeps runs to their account.

ALTER TABLE "AiRun" ADD COLUMN "lighter" BOOLEAN NOT NULL DEFAULT false;
