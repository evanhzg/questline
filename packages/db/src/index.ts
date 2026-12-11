import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient, type Prisma } from "../generated/client";

export * from "../generated/client";

export type Db = PrismaClient;

/**
 * One client per process. Prisma 7 talks to Postgres through the pg driver adapter.
 * APP_DATABASE_URL is the restricted role that row-level security applies to. DATABASE_URL owns the
 * tables and is for migrations and seeds; the app falls back to it until the restricted role is set up.
 */
export function createDb(
  connectionString = process.env.APP_DATABASE_URL || process.env.DATABASE_URL,
): Db {
  if (process.env.NODE_ENV === "production" && !process.env.APP_DATABASE_URL) {
    console.warn("APP_DATABASE_URL is not set: row-level security is not being applied.");
  }
  if (!connectionString) throw new Error("DATABASE_URL is not set");
  return new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
}

/** Who a transaction acts for. The row-level security policies read these. */
export interface Scope {
  accountId?: string;
  tokenHash?: string;
  steamId?: string;
  inviteHash?: string;
  /** A Minecraft link code being redeemed (5.3). */
  linkHash?: string;
  /** The Minecraft server device whose token was checked: it sees the links made on it (5.3). */
  deviceId?: string;
}

/** Runs queries in one transaction that can see only what the scope allows. */
export function scoped<T>(
  db: Db,
  scope: Scope,
  fn: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<T> {
  return db.$transaction(async (tx) => {
    // Local to this transaction, so nothing carries over to the next user of the pooled connection.
    await tx.$executeRaw`SELECT
      set_config('app.account_id', ${scope.accountId ?? ""}, true),
      set_config('app.token_hash', ${scope.tokenHash ?? ""}, true),
      set_config('app.steam_id', ${scope.steamId ?? ""}, true),
      set_config('app.invite_hash', ${scope.inviteHash ?? ""}, true),
      set_config('app.link_hash', ${scope.linkHash ?? ""}, true),
      set_config('app.device_id', ${scope.deviceId ?? ""}, true)`;
    return fn(tx);
  });
}

export const asAccount = <T>(
  db: Db,
  accountId: string,
  fn: (tx: Prisma.TransactionClient) => Promise<T>,
) => scoped(db, { accountId }, fn);

/**
 * The OAuth grant (7.6) holding an authorization code, access or refresh token, looked up by its hash
 * before its account is known. Change it afterwards as its account (asAccount).
 */
export const findOAuthGrant = (db: Db, tokenHash: string) =>
  scoped(db, { tokenHash }, (tx) =>
    tx.oAuthGrant.findFirst({
      where: {
        OR: [
          { codeHash: tokenHash },
          { accessHash: tokenHash },
          { refreshHash: tokenHash },
          { oldRefreshHash: tokenHash },
        ],
      },
    }),
  );

/** The device holding a token, looked up before its account is known. */
export const findDevice = (db: Db, tokenHash: string) =>
  scoped(db, { tokenHash }, (tx) => tx.device.findUnique({ where: { tokenHash } }));
