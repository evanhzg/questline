-- 7.5: friends' own AI. The key's hint and the monthly cap, and who paid for a run.
ALTER TABLE "Account" ADD COLUMN "aiKeyHint" TEXT,
ADD COLUMN "aiCapUsd" INTEGER;

ALTER TABLE "AiRun" ADD COLUMN "paidBy" TEXT;

-- The accounts the key runner works for: friends whose AI is their own API key, with a key saved.
-- Row-level security lets the app role read one account at a time; this gives the key runner only the
-- ids of these accounts, nothing else of them. Never the owner, whose AI is the owner's own plans.
CREATE FUNCTION key_accounts() RETURNS SETOF text
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
    SELECT "id" FROM "Account"
    WHERE "aiMode" = 'OWN_API_KEY' AND "aiKeyEncrypted" IS NOT NULL AND NOT "isOwner"
  $$;
