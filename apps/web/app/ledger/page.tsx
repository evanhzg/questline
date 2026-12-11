import { LedgerDashboard } from "@/components/LedgerDashboard";
import { PageHead } from "@/components/PageHead";
import { Shell } from "@/components/Shell";
import { db } from "@/lib/db";
import { loadLedger, parseLedgerWindow } from "@/lib/ledger";
import { signedIn } from "@/lib/page";

export const dynamic = "force-dynamic";

export default async function LedgerPage({
  searchParams,
}: {
  searchParams: Promise<{ days?: string }>;
}) {
  const { accountId, socketToken } = await signedIn();
  const { days } = await searchParams;
  const summary = await loadLedger(db(), accountId, parseLedgerWindow(days));
  return (
    <Shell accountId={accountId} socketToken={socketToken}>
      <PageHead kicker="AI transparency & accuracy" title="AI" accent="ledger" />
      <LedgerDashboard initial={summary} />
    </Shell>
  );
}
