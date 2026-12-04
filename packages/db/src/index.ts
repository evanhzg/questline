import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../generated/client";

export * from "../generated/client";

export type Db = PrismaClient;

/** One client per process. Prisma 7 talks to Postgres through the pg driver adapter. */
export function createDb(connectionString = process.env.DATABASE_URL): Db {
  if (!connectionString) throw new Error("DATABASE_URL is not set");
  return new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
}
