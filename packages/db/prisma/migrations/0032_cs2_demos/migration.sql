-- 6.2: CS2 demos. The round events the desktop agent read from a match's demo (never the demo itself),
-- one row per match, with the member's own line from them.
CREATE TABLE "Cs2Demo" (
    "matchId" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "format" INTEGER NOT NULL,
    "map" TEXT NOT NULL,
    "rounds" INTEGER NOT NULL,
    "player" INTEGER NOT NULL,
    "line" JSONB NOT NULL,
    "doc" JSONB NOT NULL,
    "fileName" TEXT,
    "deviceId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "Cs2Demo_pkey" PRIMARY KEY ("matchId")
);
CREATE INDEX "Cs2Demo_accountId_idx" ON "Cs2Demo"("accountId");
ALTER TABLE "Cs2Demo" ADD CONSTRAINT "Cs2Demo_matchId_fkey" FOREIGN KEY ("matchId") REFERENCES "Cs2Match"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Cs2Demo" ADD CONSTRAINT "Cs2Demo_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "Cs2Demo" ENABLE ROW LEVEL SECURITY;
CREATE POLICY cs2demo_own ON "Cs2Demo" FOR ALL
  USING ("accountId" = app_setting('account_id'))
  WITH CHECK ("accountId" = app_setting('account_id'));
