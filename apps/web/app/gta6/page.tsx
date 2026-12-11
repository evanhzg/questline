import { Gta6Tracker } from "@/components/Gta6Tracker";
import { FriendsOnGame } from "@/components/FriendsOnGame";
import { PageHead } from "@/components/PageHead";
import { Shell } from "@/components/Shell";
import { db } from "@/lib/db";
import { gta6PackLoaded, gta6State } from "@/lib/gta6";
import { signedIn } from "@/lib/page";
import { pendingReadings } from "@/lib/readings";

export const dynamic = "force-dynamic";

export default async function Gta6({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const { accountId, socketToken } = await signedIn();
  const [loaded, state, readings] = await Promise.all([
    gta6PackLoaded(db()),
    gta6State(db(), accountId),
    pendingReadings(db(), accountId, "gta6"),
  ]);
  const { tab } = await searchParams;

  return (
    <Shell accountId={accountId} socketToken={socketToken}>
      <PageHead kicker="Module · GTA 6" title="Road to" accent="100%" />
      <FriendsOnGame accountId={accountId} gameKey="gta6" />
      {loaded ? (
        <Gta6Tracker
          initial={state}
          readings={readings}
          tab={tab === "trophies" ? "trophies" : "checklist"}
          socketToken={socketToken}
        />
      ) : (
        <p className="summary">The GTA 6 pack is not loaded on this server yet.</p>
      )}
    </Shell>
  );
}
