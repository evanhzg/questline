import { asAccount, type Db } from "@questline/db";
import { checkPrefs, readPrefs, type Prefs } from "@questline/planner/prefs";
import { isTimeZone } from "@questline/planner/time";

export interface PrefsView {
  prefs: Prefs;
  /** The zone set on the account, or null for the server's. */
  timezone: string | null;
}

export async function loadPrefs(db: Db, accountId: string): Promise<PrefsView> {
  const a = await asAccount(db, accountId, (tx) =>
    tx.account.findUniqueOrThrow({
      where: { id: accountId },
      select: { prefs: true, timezone: true },
    }),
  );
  const tz = a.timezone && isTimeZone(a.timezone) ? a.timezone : null;
  return { prefs: readPrefs(a.prefs), timezone: tz };
}

/** Changes some preferences, and the time zone when given (null: the server's). Throws PrefsError. */
export async function savePrefs(
  db: Db,
  accountId: string,
  change: Partial<Prefs> & { timezone?: string | null },
): Promise<PrefsView> {
  const { timezone, ...rest } = change;
  if (timezone && !isTimeZone(timezone)) throw new PrefsErrorZone();
  return asAccount(db, accountId, async (tx) => {
    const a = await tx.account.findUniqueOrThrow({
      where: { id: accountId },
      select: { prefs: true, timezone: true },
    });
    const prefs = checkPrefs({ ...readPrefs(a.prefs), ...rest });
    await tx.account.update({
      where: { id: accountId },
      data: { prefs: { ...prefs }, ...(timezone !== undefined && { timezone }) },
    });
    const tz = timezone === undefined ? a.timezone : timezone;
    return { prefs, timezone: tz && isTimeZone(tz) ? tz : null };
  });
}

export class PrefsErrorZone extends Error {
  constructor() {
    super("Unknown time zone.");
  }
}
