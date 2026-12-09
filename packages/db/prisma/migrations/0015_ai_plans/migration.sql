-- 4.4: the owner's AI subscriptions (plan name, renewal date and cycle, limits note) per provider.
-- Typed in by the owner on /settings; Questline reads no billing. Account's row-level security
-- already keeps it to its account.

ALTER TABLE "Account" ADD COLUMN "aiPlans" JSONB NOT NULL DEFAULT '{}';
