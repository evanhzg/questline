import { createDb, type Db } from "@questline/db";

const g = globalThis as unknown as { __qlDb?: Db };

export function db(): Db {
  return (g.__qlDb ??= createDb());
}
