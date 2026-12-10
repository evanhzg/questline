import Link from "next/link";
import type { Walkthrough } from "@questline/minecraft";
import { loadWalkthrough } from "@questline/minecraft/walkthrough-store";
import { loadBuilds } from "@questline/minecraft/builds-store";
import { structureKeys } from "@questline/minecraft/structures-store";
import { PageHead } from "@/components/PageHead";
import { Shell } from "@/components/Shell";
import { TranslationProgress } from "@/components/TranslationProgress";
import { WalkthroughView, type StepBuild } from "@/components/WalkthroughView";
import { atmonsDone } from "@/lib/atmons";
import { currentGamePack } from "@/lib/atmons-route";
import { packTexts, translationStatus } from "@/lib/atmons-text";
import { db } from "@/lib/db";
import { signedIn } from "@/lib/page";
import { listLinks } from "@/lib/mclink";
import { loadPrefs } from "@/lib/prefs";
import { loadTailored } from "@/lib/tailor";

export const dynamic = "force-dynamic";

/** For you (5.10) opens first; Default is the walkthrough as written, the same for everyone (5.7). */
function ViewSwitch({ view, lang }: { view: "for-you" | "default"; lang: "en" | "fr" }) {
  const fr = lang === "fr";
  return (
    <nav className="tabs" aria-label={fr ? "Vue du guide" : "Walkthrough view"}>
      <Link href="/atmons/walkthrough" aria-current={view === "for-you" ? "page" : undefined}>
        {fr ? "Pour vous" : "For you"}
      </Link>
      <Link
        href="/atmons/walkthrough?view=default"
        aria-current={view === "default" ? "page" : undefined}
      >
        {fr ? "Par défaut" : "Default"}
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
  const fr = lang === "fr";
  const pack = await currentGamePack(db());
  // The walkthrough and the builds library are shared pack data; the quests done, the route and the
  // AI's changes are this account's own.
  const [walkthrough, tailored, done, library, translation, models, links] = pack
    ? await Promise.all([
        view === "default"
          ? (async () => {
              const texts = lang !== "en" ? await packTexts(db(), pack.id, lang) : undefined;
              return loadWalkthrough(db(), pack.id, lang, { texts });
            })()
          : null,
        view === "for-you" ? loadTailored(db(), accountId, pack, lang) : null,
        atmonsDone(db(), accountId, pack.id),
        loadBuilds(db(), pack.id),
        lang !== "en" ? translationStatus(db(), accountId, pack.id, lang) : null,
        // Which builds have a 3D model, and who can get one as a ghost in game (5.16).
        structureKeys(db(), pack.id),
        listLinks(db(), accountId),
      ])
    : [null, null, [], [], null, new Set<string>(), []];
  const builds: Record<string, StepBuild[]> = {};
  for (const b of library)
    (builds[b.step] ??= []).push({
      key: b.key,
      title: b.title,
      kind: b.kind,
      model: models.has(b.key),
    });
  const players = [...new Set(links.map((l) => l.playerName))];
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
      <PageHead
        kicker="Module · All the Mons"
        title={fr ? "Gui" : "Walk"}
        accent={fr ? "de" : "through"}
      >
        <Link className="btn ghost" href="/atmons/builds">
          {fr ? "Constructions" : "Builds"}
        </Link>
        <Link className="btn ghost" href="/atmons">
          {fr ? "Livre de quêtes" : "Quest book"}
        </Link>
      </PageHead>
      {shown ? (
        <>
          <ViewSwitch view={view} lang={lang} />
          {translation && <TranslationProgress initial={translation} lang={lang} />}
          <WalkthroughView
            key={`${pack?.id}:${view}:${lang}`}
            walkthrough={shown}
            initialDone={done}
            socketToken={socketToken}
            builds={builds}
            players={players}
            initialStep={typeof step === "string" ? step : undefined}
            lang={lang}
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
          {fr ? (
            <>
              Aucun guide n&apos;est encore chargé sur ce serveur. Il est généré lors de
              l&apos;import du livre de quêtes (<code>quests:import</code>, deploy/README.md,
              &quot;Minecraft quest book&quot;). En attendant, le{" "}
              <Link href="/atmons">livre de quêtes</Link> contient toutes les quêtes.
            </>
          ) : (
            <>
              No walkthrough is loaded on this server yet. It is written when the quest book is
              imported (<code>quests:import</code>, deploy/README.md, &quot;Minecraft quest
              book&quot;). Until then, the <Link href="/atmons">quest book</Link> has every quest.
            </>
          )}
        </p>
      )}
    </Shell>
  );
}
