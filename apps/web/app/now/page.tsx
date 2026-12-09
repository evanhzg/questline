import { asAccount } from "@questline/db";
import { loadNow } from "@questline/planner/now";
import { accountZone } from "@questline/planner/store";
import { NowCard } from "@/components/NowCard";
import { PageHead } from "@/components/PageHead";
import { Shell } from "@/components/Shell";
import { db } from "@/lib/db";
import { signedIn } from "@/lib/page";

export const dynamic = "force-dynamic";

/** The Now card on its own, for a phone's home screen and the notifications' link (3.7). */
export default async function NowPage() {
  const { accountId, socketToken } = await signedIn();
  const [state, { tz }] = await Promise.all([
    asAccount(db(), accountId, (tx) => loadNow(tx, accountId, new Date())),
    accountZone(db(), accountId),
  ]);
  return (
    <Shell accountId={accountId} socketToken={socketToken}>
      <PageHead kicker="Whatever is on, on any device" title="Right" accent="now" />
      <NowCard initial={state} tz={tz} socketToken={socketToken} big />
    </Shell>
  );
}
