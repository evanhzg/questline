// The match check (6.1): every minute the web server takes the members whose turn it is and looks
// for their new matches, each as that member. Off when the server has neither a FACEIT nor a Steam key.
import type { Db } from "@questline/db";
import { checkAccount, envSources, type Sources } from "./ingest";

/** Owner's choice (2026-12-11): every 10 minutes, for every member. */
export const POLL_MINUTES = Number(process.env.CS2_POLL_MINUTES || 10);
const OWNER_ONLY = process.env.CS2_MEMBERS === "owner";
/** Members checked a minute at most, to spread the calls. */
const PER_TICK = 5;

export async function dueAccounts(db: Db, every = POLL_MINUTES, max = PER_TICK) {
  return db.$queryRaw<{ id: string; steamId: string }[]>`
    SELECT * FROM cs2_due_accounts(${`${every} minutes`}::interval, ${OWNER_ONLY}, ${max}::int)`;
}

export async function pollOnce(
  db: Db,
  onNew: (accountId: string, added: number) => void,
  src: Sources = envSources(),
  now = new Date(),
) {
  if (!src.faceitKey && !src.steamKey) return 0;
  let checked = 0;
  for (const a of await dueAccounts(db)) {
    try {
      const r = await checkAccount(db, a.id, a.steamId, src, now);
      if (r.added) onNew(a.id, r.added);
      checked++;
    } catch (e) {
      console.error(`cs2 check ${a.id}:`, e instanceof Error ? e.message : e);
    }
  }
  return checked;
}

export function startCs2Poller(db: () => Db, onNew: (accountId: string, added: number) => void) {
  const src = envSources();
  if (!src.faceitKey && !src.steamKey) {
    console.log("CS2 match check off: no FACEIT_API_KEY or STEAM_WEB_API_KEY");
    return () => undefined;
  }
  let busy = false;
  const t = setInterval(() => {
    if (busy) return;
    busy = true;
    void pollOnce(db(), onNew, src)
      .catch((e) => console.error("cs2 poll:", e))
      .finally(() => (busy = false));
  }, 60_000);
  t.unref();
  console.log(`CS2 match check every ${POLL_MINUTES} min`);
  return () => clearInterval(t);
}
