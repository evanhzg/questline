import Link from "next/link";
import type { Walkthrough } from "@questline/minecraft";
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
import { loadTailored } from "@/lib/tailor";

export const dynamic = "force-dynamic";

/** For you (5.10) opens first; Default is the walkthrough as written, the same for everyone (5.7). */
function ViewSwitch({ view }: { view: "for-you" | "default" }) {
  return (
    <nav className="tabs" aria-label="Walkthrough view">
      <Link href="/atmons/walkthrough" aria-current={view === "for-you" ? "page" : undefined}>
        For you
      </Link>
      <Link
        href="/atmons/walkthrough?view=default"
        aria-current={view === "default" ? "page" : undefined}
      >
        Default
      </Link>
    </nav>
  );
}

export default async function WalkthroughPage({
  searchParams,
}: {
  searchParams: Promise<{ step?: string | string[]; view?: string | string[] }>;
}) {
  const { accountId, socketToken } = await signedIn();
  const { step, view: asked } = await searchParams;
  // A build's "pays off at" link names a step of the default walkthrough.
  const view = asked === "default" || typeof step === "string" ? "default" : "for-you";
  const lang = (await loadPrefs(db(), accountId)).prefs.language;
  const pack = await currentGamePack(db());
  // The walkthrough and the builds library are shared pack data; the quests done, the route and the
  // AI's changes are this account's own.
  const [walkthrough, tailored, done, library] = pack
    ? await Promise.all([
        view === "default" ? loadWalkthrough(db(), pack.id) : null,
        view === "for-you" ? loadTailored(db(), accountId, pack) : null,
        atmonsDone(db(), accountId, pack.id),
        loadBuilds(db(), pack.id),
      ])
    : [null, null, [], []];
  const builds: Record<string, StepBuild[]> = {};
  for (const b of library)
    (builds[b.step] ??= []).push({ key: b.key, title: b.title, kind: b.kind });
  // For you goes through the same view: its runs of steps stand for chapters.
  const shown: Walkthrough | null = tailored
    ? {
        format: 1,
        ...(tailored.tailored.packVersion ? { packVersion: tailored.tailored.packVersion } : {}),
        chapters: tailored.tailored.segments,
        counts: {
          chapters: tailored.tailored.segments.length,
          steps: tailored.tailored.counts.steps,
          quests: tailored.tailored.segments.reduce((n, s) => n + s.quests, 0),
          details: 0,
        },
        sources: [],
      }
    : walkthrough;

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
      {shown ? (
        <>
          <ViewSwitch view={view} />
          {lang !== "en" && (
            <p className="hint">The walkthrough is in English for now; the quest book is not.</p>
          )}
          <WalkthroughView
            key={`${pack?.id}:${view}`}
            walkthrough={shown}
            initialDone={done}
            socketToken={socketToken}
            builds={builds}
            initialStep={typeof step === "string" ? step : undefined}
            tailored={
              tailored
                ? {
                    skipped: tailored.tailored.skipped,
                    counts: tailored.tailored.counts,
                    goal: tailored.goal,
                    player: tailored.player,
                  }
                : undefined
            }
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
