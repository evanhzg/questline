-- Row-level security: a backstop under the per-account filters in the code.
-- The table owner (migrations, seed, backups as superuser) bypasses these policies, so applying this
-- changes nothing until the app connects as the restricted role from packages/db/sql/app-role.sql.
--
-- The app names who it acts for with transaction-local settings (see packages/db/src/index.ts):
--   app.account_id   the signed-in account
--   app.token_hash   a device token being checked, before its account is known
--   app.steam_id     a Steam sign-in being completed
--   app.invite_hash  an invite code being redeemed
-- An unset setting reads as NULL and matches no row.

CREATE FUNCTION app_setting(name text) RETURNS text
  LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('app.' || name, true), '') $$;


ALTER TABLE "Account" ENABLE ROW LEVEL SECURITY;
CREATE POLICY account_read ON "Account" FOR SELECT
  USING ("id" = app_setting('account_id') OR "steamId" = app_setting('steam_id'));
CREATE POLICY account_signup ON "Account" FOR INSERT
  WITH CHECK ("steamId" = app_setting('steam_id'));
CREATE POLICY account_edit ON "Account" FOR UPDATE
  USING ("id" = app_setting('account_id'))
  WITH CHECK ("id" = app_setting('account_id'));

ALTER TABLE "Invite" ENABLE ROW LEVEL SECURITY;
CREATE POLICY invite_issuer ON "Invite" FOR ALL
  USING ("issuerId" = app_setting('account_id'))
  WITH CHECK ("issuerId" = app_setting('account_id'));
CREATE POLICY invite_read_by_code ON "Invite" FOR SELECT
  USING ("codeHash" = app_setting('invite_hash'));
CREATE POLICY invite_redeem ON "Invite" FOR UPDATE
  USING ("codeHash" = app_setting('invite_hash'))
  WITH CHECK ("codeHash" = app_setting('invite_hash'));

ALTER TABLE "Share" ENABLE ROW LEVEL SECURITY;
CREATE POLICY share_owner ON "Share" FOR ALL
  USING ("ownerId" = app_setting('account_id'))
  WITH CHECK ("ownerId" = app_setting('account_id'));
CREATE POLICY share_friend_read ON "Share" FOR SELECT
  USING ("friendId" = app_setting('account_id'));

ALTER TABLE "Device" ENABLE ROW LEVEL SECURITY;
CREATE POLICY device_account ON "Device" FOR ALL
  USING ("accountId" = app_setting('account_id'))
  WITH CHECK ("accountId" = app_setting('account_id'));
CREATE POLICY device_read_by_token ON "Device" FOR SELECT
  USING ("tokenHash" = app_setting('token_hash'));

ALTER TABLE "Progress" ENABLE ROW LEVEL SECURITY;
CREATE POLICY by_account ON "Progress" FOR ALL
  USING ("accountId" = app_setting('account_id'))
  WITH CHECK ("accountId" = app_setting('account_id'));

ALTER TABLE "Task" ENABLE ROW LEVEL SECURITY;
CREATE POLICY by_account ON "Task" FOR ALL
  USING ("accountId" = app_setting('account_id'))
  WITH CHECK ("accountId" = app_setting('account_id'));

ALTER TABLE "Revision" ENABLE ROW LEVEL SECURITY;
CREATE POLICY by_account ON "Revision" FOR ALL
  USING ("accountId" = app_setting('account_id'))
  WITH CHECK ("accountId" = app_setting('account_id'));

ALTER TABLE "AiRun" ENABLE ROW LEVEL SECURITY;
CREATE POLICY by_account ON "AiRun" FOR ALL
  USING ("accountId" = app_setting('account_id'))
  WITH CHECK ("accountId" = app_setting('account_id'));

ALTER TABLE "UsageReading" ENABLE ROW LEVEL SECURITY;
CREATE POLICY by_account ON "UsageReading" FOR ALL
  USING ("accountId" = app_setting('account_id'))
  WITH CHECK ("accountId" = app_setting('account_id'));

ALTER TABLE "PlaySession" ENABLE ROW LEVEL SECURITY;
CREATE POLICY by_account ON "PlaySession" FOR ALL
  USING ("accountId" = app_setting('account_id'))
  WITH CHECK ("accountId" = app_setting('account_id'));

ALTER TABLE "MetricSnapshot" ENABLE ROW LEVEL SECURITY;
CREATE POLICY by_account ON "MetricSnapshot" FOR ALL
  USING ("accountId" = app_setting('account_id'))
  WITH CHECK ("accountId" = app_setting('account_id'));

ALTER TABLE "AvailabilityRule" ENABLE ROW LEVEL SECURITY;
CREATE POLICY by_account ON "AvailabilityRule" FOR ALL
  USING ("accountId" = app_setting('account_id'))
  WITH CHECK ("accountId" = app_setting('account_id'));

ALTER TABLE "FixedEvent" ENABLE ROW LEVEL SECURITY;
CREATE POLICY by_account ON "FixedEvent" FOR ALL
  USING ("accountId" = app_setting('account_id'))
  WITH CHECK ("accountId" = app_setting('account_id'));

ALTER TABLE "DayPlan" ENABLE ROW LEVEL SECURITY;
CREATE POLICY by_account ON "DayPlan" FOR ALL
  USING ("accountId" = app_setting('account_id'))
  WITH CHECK ("accountId" = app_setting('account_id'));

ALTER TABLE "Event" ENABLE ROW LEVEL SECURITY;
CREATE POLICY by_account ON "Event" FOR ALL
  USING ("accountId" = app_setting('account_id'))
  WITH CHECK ("accountId" = app_setting('account_id') AND ("Event"."deviceId" IS NULL OR EXISTS (SELECT 1 FROM "Device" p WHERE p."id" = "Event"."deviceId" AND p."accountId" = app_setting('account_id'))));

ALTER TABLE "Comment" ENABLE ROW LEVEL SECURITY;
CREATE POLICY by_account ON "Comment" FOR ALL
  USING ("accountId" = app_setting('account_id'))
  WITH CHECK ("accountId" = app_setting('account_id') AND ("Comment"."taskId" IS NULL OR EXISTS (SELECT 1 FROM "Task" p WHERE p."id" = "Comment"."taskId" AND p."accountId" = app_setting('account_id'))) AND ("Comment"."aiRunId" IS NULL OR EXISTS (SELECT 1 FROM "AiRun" p WHERE p."id" = "Comment"."aiRunId" AND p."accountId" = app_setting('account_id'))));

ALTER TABLE "Proposal" ENABLE ROW LEVEL SECURITY;
CREATE POLICY by_account ON "Proposal" FOR ALL
  USING ("accountId" = app_setting('account_id'))
  WITH CHECK ("accountId" = app_setting('account_id') AND ("Proposal"."aiRunId" IS NULL OR EXISTS (SELECT 1 FROM "AiRun" p WHERE p."id" = "Proposal"."aiRunId" AND p."accountId" = app_setting('account_id'))));

ALTER TABLE "TaskRule" ENABLE ROW LEVEL SECURITY;
CREATE POLICY by_task ON "TaskRule" FOR ALL
  USING (EXISTS (SELECT 1 FROM "Task" p WHERE p."id" = "TaskRule"."taskId" AND p."accountId" = app_setting('account_id')))
  WITH CHECK (EXISTS (SELECT 1 FROM "Task" p WHERE p."id" = "TaskRule"."taskId" AND p."accountId" = app_setting('account_id')));

ALTER TABLE "Block" ENABLE ROW LEVEL SECURITY;
CREATE POLICY by_day_plan ON "Block" FOR ALL
  USING (EXISTS (SELECT 1 FROM "DayPlan" p WHERE p."id" = "Block"."dayPlanId" AND p."accountId" = app_setting('account_id')))
  WITH CHECK (EXISTS (SELECT 1 FROM "DayPlan" p WHERE p."id" = "Block"."dayPlanId" AND p."accountId" = app_setting('account_id')) AND ("Block"."taskId" IS NULL OR EXISTS (SELECT 1 FROM "Task" p WHERE p."id" = "Block"."taskId" AND p."accountId" = app_setting('account_id'))));
