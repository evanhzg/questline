import { pendingEvolution } from "@questline/planner/evolution-store";
import { CheckIns } from "@/components/CheckIns";
import { EvolutionSignals } from "@/components/EvolutionSignals";
import { PageHead } from "@/components/PageHead";
import { Planner, type PlannerTab } from "@/components/Planner";
import { Shell } from "@/components/Shell";
import { db } from "@/lib/db";
import { toEvolutionView } from "@/lib/evolution";
import { signedIn } from "@/lib/page";
import { plannerState } from "@/lib/planner";

export const dynamic = "force-dynamic";

const TABS: PlannerTab[] = ["week", "template", "tuning", "calendars"];

export default async function PlannerPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string; week?: string }>;
}) {
  const { accountId, socketToken } = await signedIn();
  const { tab, week } = await searchParams;
  const [state, evolution] = await Promise.all([
    plannerState(db(), accountId, week),
    pendingEvolution(db(), accountId),
  ]);
  return (
    <Shell accountId={accountId} socketToken={socketToken}>
      <PageHead kicker="Your time, half-hour by half-hour" title="Weekly" accent="planner" />
      <CheckIns socketToken={socketToken} tz={state.tz} />
      <EvolutionSignals
        initial={evolution.map(toEvolutionView)}
        socketToken={socketToken}
        allowScan
      />
      <Planner
        initial={state}
        tab={TABS.includes(tab as PlannerTab) ? (tab as PlannerTab) : "week"}
        socketToken={socketToken}
      />
    </Shell>
  );
}
