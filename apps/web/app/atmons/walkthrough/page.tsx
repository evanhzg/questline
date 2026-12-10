import Link from "next/link";
import { loadWalkthrough } from "@questline/minecraft/walkthrough-store";
import { PageHead } from "@/components/PageHead";
import { Shell } from "@/components/Shell";
import { loadBuilds } from "@questline/minecraft/builds-store";
import { WalkthroughView, type StepBuild } from "@/components/WalkthroughView";
import { atmonsDone } from "@/lib/atmons";
import { currentGamePack } from "@/lib/atmons-route";
import { db } from "@/lib/db";
import { signedIn } from "@/lib/page";
import { loadPrefs } from "@/lib/prefs";

export const dynamic = "force-dynamic";

export default async function WalkthroughPage({
  searchParams,
}: {
  searchParams: Promise<{ step?: string | string[] }>;
}) {
  const { accountId, socketToken } = await signedIn();
  const { step } = await searchParams;
  const lang = (await loadPrefs(db(), accountId)).prefs.language;
  const pack = await currentGamePack(db());
  // The walkthrough and the builds library are shared pack data; the quests done are this account's own.
  const [walkthrough, done, library] = pack
    ? await Promise.all([
        loadWalkthrough(db(), pack.id),
        atmonsDone(db(), accountId, pack.id),
        loadBuilds(db(), pack.id),
      ])
    : [null, [], []];
  const builds: Record<string, StepBuild[]> = {};
  for (const b of library)
    (builds[b.step] ??= []).push({ key: b.key, title: b.title, kind: b.kind });

  return (
    <Shell accountId={accountId} socketToken={socketToken}>
      <PageHead kicker="Module · All the Mons" title="Walk" accent="through">
        <Link className="btn ghost" href="/atmons/builds">
          Builds
        </Link>
        <Link className="btn ghost" href="/atmons">
          Quest book
        </Link>
      </PageHead>
      {walkthrough ? (
        <>
          {lang !== "en" && (
            <p className="hint">The walkthrough is in English for now; the quest book is not.</p>
          )}
          <WalkthroughView
            key={pack?.id}
            walkthrough={walkthrough}
            initialDone={done}
            socketToken={socketToken}
            builds={builds}
            initialStep={typeof step === "string" ? step : undefined}
          />
        </>
      ) : (
        <p className="summary">
          No walkthrough is loaded on this server yet. It is written when the quest book is imported
          (<code>quests:import</code>, deploy/README.md, &quot;Minecraft quest book&quot;). Until
          then, the <Link href="/atmons">quest book</Link> has every quest.
        </p>
      )}
    </Shell>
  );
}
