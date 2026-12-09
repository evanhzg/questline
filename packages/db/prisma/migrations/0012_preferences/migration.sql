-- 4.1: look and start-up preferences on the account (theme, start page, hidden games, clock, date order).

ALTER TABLE "Account" ADD COLUMN "prefs" JSONB NOT NULL DEFAULT '{}';
