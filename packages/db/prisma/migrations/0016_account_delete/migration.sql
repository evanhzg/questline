-- 4.5: an account can delete itself and what it holds. The app role could not delete an Account row or
-- a share where the account is the friend (rows delete silently to nothing under row-level security).

CREATE POLICY account_delete ON "Account" FOR DELETE
  USING ("id" = app_setting('account_id'));
CREATE POLICY share_friend_delete ON "Share" FOR DELETE
  USING ("friendId" = app_setting('account_id'));
