import {
  changeAiPlans,
  nextRenewal,
  readAiPlans,
  type AiPlans,
  type AiPlansChange,
  type Renewal,
} from "@questline/ai";
import { asAccount, type Db, type Prisma } from "@questline/db";
import { isTimeZone } from "@questline/planner/time";

export interface AiPlansView {
  plans: AiPlans;
  /** The next renewal of each plan, rolled forward by its cycle; null with no date. */
  renewals: Record<"claude" | "gemini", Renewal | null>;
}

/** Today's date, YYYY-MM-DD, in the account's time zone (the server's when none is set). */
export function todayIn(tz: string | null, now = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: tz && isTimeZone(tz) ? tz : undefined,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

export const planView = (plans: AiPlans, tz: string | null, now = new Date()): AiPlansView => {
  const today = todayIn(tz, now);
  return {
    plans,
    renewals: {
      claude: nextRenewal(plans.claude, today),
      gemini: nextRenewal(plans.gemini, today),
    },
  };
};

export async function loadAiPlans(db: Db, accountId: string): Promise<AiPlansView> {
  const a = await asAccount(db, accountId, (tx) =>
    tx.account.findUniqueOrThrow({
      where: { id: accountId },
      select: { aiPlans: true, timezone: true },
    }),
  );
  return planView(readAiPlans(a.aiPlans), a.timezone);
}

/** Applies a change from the page. Throws AiSettingsError with a reason to show. */
export async function saveAiPlans(
  db: Db,
  accountId: string,
  change: AiPlansChange,
): Promise<AiPlansView> {
  const a = await asAccount(db, accountId, async (tx) => {
    const cur = await tx.account.findUniqueOrThrow({
      where: { id: accountId },
      select: { aiPlans: true, timezone: true },
    });
    const next = changeAiPlans(readAiPlans(cur.aiPlans), change);
    await tx.account.update({
      where: { id: accountId },
      data: { aiPlans: next as unknown as Prisma.InputJsonValue },
    });
    return { next, timezone: cur.timezone };
  });
  return planView(a.next, a.timezone);
}
