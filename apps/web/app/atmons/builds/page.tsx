import Link from "next/link";
import { loadBuilds } from "@questline/minecraft/builds-store";
import { structureKeys } from "@questline/minecraft/structures-store";
import { BuildsView } from "@/components/BuildsView";
import { PageHead } from "@/components/PageHead";
import { Shell } from "@/components/Shell";
import { currentGamePack } from "@/lib/atmons-route";
import { acceptedNotYetPublished, stepRefs, waitingBuilds } from "@/lib/builds";
import type { StepRef } from "@/lib/builds-view";
import { db } from "@/lib/db";
import { signedIn } from "@/lib/page";
import { maySendStructures } from "@/lib/structures";

export const dynamic = "force-dynamic";

export default async function BuildsPage() {
  const { accountId, socketToken } = await signedIn();
  const pack = await currentGamePack(db());
  // The library is shared pack data; the drafts waiting for review are this account's own.
  const [builds, waiting, onTheirWay, steps, models, owner] = pack
    ? await Promise.all([
        loadBuilds(db(), pack.id),
        waitingBuilds(db(), accountId, pack.id),
        acceptedNotYetPublished(db(), accountId),
        stepRefs(db(), pack.id),
        structureKeys(db(), pack.id),
        maySendStructures(db(), accountId),
      ])
    : [[], [], [], {} as Record<string, StepRef>, new Set<string>(), false];

  return (
    <Shell accountId={accountId} socketToken={socketToken}>
      <PageHead kicker="Module · All the Mons" title="Bui" accent="lds">
        <Link className="btn ghost" href="/atmons/walkthrough">
          Walkthrough
        </Link>
      </PageHead>
      {pack ? (
        <BuildsView
          builds={builds}
          waiting={waiting}
          onTheirWay={onTheirWay}
          steps={steps}
          models={[...models]}
          owner={owner}
        />
      ) : (
        <p className="summary">
          No quest book is loaded on this server yet, so there is no walkthrough to tie builds to (
          <code>quests:import</code>, deploy/README.md).
        </p>
      )}
    </Shell>
  );
}
