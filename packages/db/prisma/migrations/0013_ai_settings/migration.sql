-- 4.2: AI management on the account. `ai` is the owner's choices (providers on or off, a model, effort or
-- off per job); `aiStatus` is what the runner last saw of each provider. Account's row-level security
-- already keeps both to their account.

ALTER TABLE "Account" ADD COLUMN "ai" JSONB NOT NULL DEFAULT '{}';
ALTER TABLE "Account" ADD COLUMN "aiStatus" JSONB NOT NULL DEFAULT '{}';
