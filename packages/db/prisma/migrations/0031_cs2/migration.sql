-- 6.1: CS2 ingest. Each member's FACEIT and Steam links, and their matches.
CREATE TABLE "Cs2Link" (
    "accountId" TEXT NOT NULL,
    "faceitId" TEXT,
    "faceitNickname" TEXT,
    "faceitElo" INTEGER,
    "faceitLevel" INTEGER,
    "steamAuthCode" TEXT,
    "steamShareCode" TEXT,
    "checkedAt" TIMESTAMP(3),
    "error" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "Cs2Link_pkey" PRIMARY KEY ("accountId")
);
ALTER TABLE "Cs2Link" ADD CONSTRAINT "Cs2Link_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "Cs2Match" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "sourceId" TEXT NOT NULL,
    "playedAt" TIMESTAMP(3) NOT NULL,
    "timeExact" BOOLEAN NOT NULL DEFAULT true,
    "map" TEXT,
    "mode" TEXT,
    "result" TEXT,
    "score" TEXT,
    "stats" JSONB,
    "meta" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "Cs2Match_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "Cs2Match_accountId_source_sourceId_key" ON "Cs2Match"("accountId", "source", "sourceId");
CREATE INDEX "Cs2Match_accountId_playedAt_idx" ON "Cs2Match"("accountId", "playedAt");
ALTER TABLE "Cs2Match" ADD CONSTRAINT "Cs2Match_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "Cs2Link" ENABLE ROW LEVEL SECURITY;
CREATE POLICY cs2link_own ON "Cs2Link" FOR ALL
  USING ("accountId" = app_setting('account_id'))
  WITH CHECK ("accountId" = app_setting('account_id'));
ALTER TABLE "Cs2Match" ENABLE ROW LEVEL SECURITY;
CREATE POLICY cs2match_own ON "Cs2Match" FOR ALL
  USING ("accountId" = app_setting('account_id'))
  WITH CHECK ("accountId" = app_setting('account_id'));

-- The web server's match check runs for every member in turn, each as that account. This tells it
-- whose turn it is, and nothing else: the account and its Steam ID. Due: never checked; linked
-- (FACEIT or Steam codes) and not checked for `every`; or not linked and not checked for a day,
-- in case they start playing FACEIT.
CREATE FUNCTION cs2_due_accounts(every interval, owner_only boolean, max_rows integer)
  RETURNS TABLE ("id" text, "steamId" text)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
    SELECT a."id", a."steamId"
    FROM "Account" a
    LEFT JOIN "Cs2Link" l ON l."accountId" = a."id"
    WHERE (NOT owner_only OR a."isOwner")
      AND a."steamId" ~ '^[0-9]{17}$'
      AND (
        l."accountId" IS NULL OR l."checkedAt" IS NULL
        OR ((l."faceitId" IS NOT NULL OR l."steamAuthCode" IS NOT NULL) AND l."checkedAt" < now() - every)
        OR l."checkedAt" < now() - interval '1 day'
      )
    ORDER BY l."checkedAt" NULLS FIRST
    LIMIT max_rows
  $$;
