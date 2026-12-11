import Link from "next/link";
import type { ReactNode } from "react";
import { asAccount } from "@questline/db";
import { mcPack } from "@questline/minecraft";
import { isEvolutionProposal } from "@questline/planner/evolution-store";
import { db } from "@/lib/db";
import { isBuildsProposal } from "@/lib/builds";
import { hiddenHrefsForGames } from "@/lib/nav";
import { loadPrefs } from "@/lib/prefs";
import { currentPhase, doneCount, gateOf, roadmap, steps } from "@/lib/roadmap";
import { AiRunner, BudgetChip } from "./AiBudget";
import { Notices } from "./Notices";
import { BottomNav, RailNav } from "./Nav";
import { PrefsProvider } from "./Prefs";
import { ThemeToggle } from "./ThemeToggle";

function Milestone() {
  const cur = currentPhase(roadmap);
  if (!cur) return null;
  const gate = gateOf(cur.phase);
  return (
    <section className="milestone">
      <p className="top">
        <span>{cur.phase.name}</span>
        <span className="mono">
          {doneCount(cur.phase)} / {steps(cur.phase).length}
        </span>
      </p>
      <p>{gate?.label ?? cur.phase.blurb}</p>
    </section>
  );
}

const Brand = () => (
  <Link className="brand" href="/">
    <span className="seal" aria-hidden="true" />
    Questline
  </Link>
);

/**
 * What every signed-in page shares: the navigation rail, the workspace and the live rail. A phone
 * gets a top bar and a bottom bar instead of the rails.
 */
export async function Shell({
  accountId,
  socketToken,
  children,
}: {
  accountId: string;
  socketToken: string;
  children: ReactNode;
}) {
  const [[account, pending], { prefs }] = await Promise.all([
    asAccount(db(), accountId, (tx) =>
      Promise.all([
        tx.account.findUniqueOrThrow({
          where: { id: accountId },
          select: { displayName: true, handle: true, avatarUrl: true },
        }),
        tx.proposal.findMany({
          where: { accountId, status: "PENDING" },
          select: { ops: true },
        }),
      ]),
    ),
    loadPrefs(db(), accountId),
  ]);
  // Task proposals wait on Quests; builds/3D drafts wait on their pack's Builds page (5.8, 5.17);
  // evolution signals wait on Planner and Home (7.2).
  const buildsProposals = pending.filter((p) => isBuildsProposal(p.ops));
  const evolutionWaiting = pending.filter((p) => isEvolutionProposal(p.ops)).length;
  const waiting = pending.length - buildsProposals.length - evolutionWaiting;
  const packIds = [
    ...new Set(
      buildsProposals
        .map((p) => (p.ops as { packId?: unknown } | null)?.packId)
        .filter((id): id is string => typeof id === "string" && id.length > 0),
    ),
  ];
  const packs = packIds.length
    ? await db().knowledgePack.findMany({
        where: { id: { in: packIds } },
        select: { id: true, gameKey: true },
      })
    : [];
  const gameByPack = new Map(packs.map((p) => [p.id, p.gameKey]));
  const buildsWaitingByHref: Record<string, number> = {};
  for (const p of buildsProposals) {
    const pid = (p.ops as { packId?: unknown } | null)?.packId;
    const game = typeof pid === "string" ? gameByPack.get(pid) : undefined;
    const href = `${mcPack(game ?? "atmons")?.href ?? "/atmons"}/builds`;
    buildsWaitingByHref[href] = (buildsWaitingByHref[href] ?? 0) + 1;
  }
  // A hidden game leaves the menu; its page still opens by address.
  const hidden = hiddenHrefsForGames(prefs.hiddenGames);
  const initials = account.displayName.slice(0, 2);
  return (
    <PrefsProvider prefs={prefs}>
      <div className="shell">
        <aside className="rail">
          <Brand />
          <RailNav
            waiting={waiting}
            evolutionWaiting={evolutionWaiting}
            buildsWaitingByHref={buildsWaitingByHref}
            hidden={hidden}
          />
          <div className="rail-foot">
            <BudgetChip socketToken={socketToken} />
            <div className="who">
              <Link className="avatar" href={`/u/${account.handle}`} aria-label="Your profile">
                {account.avatarUrl ? <img src={account.avatarUrl} alt="" /> : initials}
              </Link>
              <Link href={`/u/${account.handle}`} style={{ minWidth: 0 }} className="who-name">
                <b title={account.displayName}>{account.displayName}</b>
                <small>@{account.handle}</small>
              </Link>
            </div>
            <div className="rail-actions">
              <ThemeToggle />
              <form action="/api/auth/logout" method="post">
                <button className="quiet">Sign out</button>
              </form>
            </div>
            <span className="version">Questline {process.env.QUESTLINE_RELEASE}</span>
          </div>
        </aside>

        <div style={{ minWidth: 0 }}>
          <header className="topbar">
            <Brand />
            <span className="who">
              <BudgetChip socketToken={socketToken} />
              <Link className="avatar" href="/settings" aria-label="Your account and settings">
                {account.avatarUrl ? <img src={account.avatarUrl} alt="" /> : initials}
              </Link>
            </span>
          </header>
          <main className="work">{children}</main>
        </div>

        <aside className="live" aria-label="Live status">
          <AiRunner socketToken={socketToken} />
          <Milestone />
        </aside>
        <Notices />
        <BottomNav hidden={hidden} />
      </div>
    </PrefsProvider>
  );
}
