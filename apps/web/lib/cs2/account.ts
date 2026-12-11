import { asAccount, type Db } from "@questline/db";

export const steamIdOf = async (db: Db, accountId: string) =>
  (
    await asAccount(db, accountId, (tx) =>
      tx.account.findUniqueOrThrow({ where: { id: accountId }, select: { steamId: true } }),
    )
  ).steamId;
