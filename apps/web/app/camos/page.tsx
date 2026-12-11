import { db } from "@/lib/db";
import { signedIn } from "@/lib/page";
import { camoState, packLoaded } from "@/lib/camos";
import { pendingReadings } from "@/lib/readings";
import { CamoGrid } from "@/components/CamoGrid";
import { FriendsOnGame } from "@/components/FriendsOnGame";
import { PageHead } from "@/components/PageHead";
import { Shell } from "@/components/Shell";

export const dynamic = "force-dynamic";

export default async function Camos() {
  const { accountId, socketToken } = await signedIn();
  const [loaded, camos, readings] = await Promise.all([
    packLoaded(db()),
    camoState(db(), accountId),
    pendingReadings(db(), accountId),
  ]);
  return (
    <Shell accountId={accountId} socketToken={socketToken}>
      <PageHead kicker="Module · COD MW4" title="Camo" accent="grind" />
      <FriendsOnGame accountId={accountId} gameKey="mw4" />
      {loaded ? (
        <CamoGrid initial={camos} readings={readings} socketToken={socketToken} />
      ) : (
        <p className="summary">The camo pack is not loaded on this server yet.</p>
      )}
    </Shell>
  );
}
