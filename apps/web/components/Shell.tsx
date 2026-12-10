import Link from "next/link";
import type { ReactNode } from "react";
import { asAccount } from "@questline/db";
import { GAMES } from "@questline/planner/prefs";
import { db } from "@/lib/db";
import { isBuildsProposal } from "@/lib/builds";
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
        tx.account.findUniqueOrThrow({ where: { id: accountId }, select: { displayName: true } }),
        tx.proposal.findMany({
          where: { accountId, status: "PENDING" },
          select: { ops: true },
        }),
      ]),
    ),
    loadPrefs(db(), accountId),
  ]);
  // Task proposals wait on Quests; the builds library's drafts (5.8), on /atmons/builds.
  const buildsWaiting = pending.filter((p) => isBuildsProposal(p.ops)).length;
  const waiting = pending.length - buildsWaiting;
  // A hidden game leaves the menu; its page still opens by address.
  const hidden = GAMES.filter((g) => prefs.hiddenGames.includes(g.key)).flatMap((g) =>
    // The walkthrough belongs to All the Mons.
    g.key === "atmons"
      ? [g.href, `${g.href}/walkthrough`, `${g.href}/builds`, `${g.href}/download`]
      : [g.href],
  );
  const initials = account.displayName.slice(0, 2);
  return (
    <PrefsProvider prefs={prefs}>
      <div className="shell">
        <aside className="rail">
          <Brand />
          <RailNav waiting={waiting} buildsWaiting={buildsWaiting} hidden={hidden} />
          <div className="rail-foot">
            <BudgetChip socketToken={socketToken} />
            <div className="who">
              <span className="avatar" aria-hidden="true">
                {initials}
              </span>
              <span style={{ minWidth: 0 }}>
                <b title={account.displayName}>{account.displayName}</b>
                <small>Steam linked</small>
              </span>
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
                {initials}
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
