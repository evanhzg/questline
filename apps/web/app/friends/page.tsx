import { redirect } from "next/navigation";
import { FriendsBoard } from "@/components/FriendsBoard";
import { PageHead } from "@/components/PageHead";
import { Shell } from "@/components/Shell";
import { currentAccountId } from "@/lib/session";
import { db } from "@/lib/db";
import { loadFriends, refreshCards } from "@/lib/friends";
import { signedIn } from "@/lib/page";
import { loadPrefs } from "@/lib/prefs";

export const dynamic = "force-dynamic";

/** Your friends (7.7): what they share with you, what you share with them, links and blocks. */
export default async function Friends({
  searchParams,
}: {
  searchParams: Promise<{ add?: string }>;
}) {
  const { add } = await searchParams;
  // A friend link opened signed out: sign in with Steam, then come back here.
  if (add && !(await currentAccountId()))
    redirect(`/api/auth/steam?next=${encodeURIComponent(`/friends?add=${add}`)}`);
  const { accountId, socketToken } = await signedIn();
  // Your own figures, fresh for the friends you share them with.
  await refreshCards(db(), accountId).catch(() => undefined);
  const [view, { prefs }] = await Promise.all([
    loadFriends(db(), accountId),
    loadPrefs(db(), accountId),
  ]);
  return (
    <Shell accountId={accountId} socketToken={socketToken}>
      <PageHead kicker="Sharing off by default · one tap per item" title="Your" accent="friends" />
      <FriendsBoard
        initial={JSON.parse(JSON.stringify(view))}
        socketToken={socketToken}
        addCode={add}
        showOnline={prefs.showOnline}
      />
    </Shell>
  );
}
