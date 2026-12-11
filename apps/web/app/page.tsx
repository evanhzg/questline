import Link from "next/link";
import { completion, earnedTrophies, LINES, TROPHIES } from "@questline/gta6";
import { gta6State } from "@/lib/gta6";
import { buildGraph, evaluate, GATES, ref, WEAPONS } from "@questline/mw4";
import { camoState, packLoaded } from "@/lib/camos";
import { MC_PACKS } from "@questline/minecraft";
import { atmonsBook, atmonsDone, tally } from "@/lib/atmons";
import { db } from "@/lib/db";
import { signedIn } from "@/lib/page";
import { pendingProposals } from "@/lib/proposals";
import { currentPhase, doneCount, roadmap, steps } from "@/lib/roadmap";
import { asAccount } from "@questline/db";
import { pendingEvolution } from "@questline/planner/evolution-store";
import { loadNow } from "@questline/planner/now";
import { accountZone } from "@questline/planner/store";
import { loadPrefs } from "@/lib/prefs";
import { toEvolutionView } from "@/lib/evolution";
import { EvolutionSignals } from "@/components/EvolutionSignals";
import { NowCard } from "@/components/NowCard";
import { FriendsStrip } from "@/components/FriendsStrip";
import { listTasks } from "@/lib/tasks";
import { HomeProposals, Today } from "@/components/HomeLive";
import { PageHead } from "@/components/PageHead";
import { Shell } from "@/components/Shell";

export const dynamic = "force-dynamic";

const MODULES = [
  { id: "", label: "All modules" },
  { id: "mw4", label: "COD MW4" },
  { id: "gta6", label: "GTA 6" },
  ...MC_PACKS.map((p) => ({ id: p.key, label: p.name })),
  { id: "projects", label: "Projects" },
] as const;
const NEXT_UP = 5;

const share = (n: number, of: number) => `${of ? Math.round((n / of) * 100) : 0}%`;

function Meter({ n, of, tone }: { n: number; of: number; tone?: string }) {
  return (
    <div className={`meter ${tone ?? ""}`} aria-hidden="true">
      <b style={{ width: share(n, of) }} />
    </div>
  );
}

export default async function Home({
  searchParams,
}: {
  searchParams: Promise<{ module?: string }>;
}) {
  const { accountId, socketToken } = await signedIn();
  const [tasks, proposals, evolution, camoPack, camos, gta, nowState, zone, { prefs }] =
    await Promise.all([
      listTasks(db(), accountId),
      pendingProposals(db(), accountId),
      pendingEvolution(db(), accountId),
      packLoaded(db()),
      camoState(db(), accountId),
      gta6State(db(), accountId),
      asAccount(db(), accountId, (tx) => loadNow(tx, accountId, new Date())),
      accountZone(db(), accountId),
      loadPrefs(db(), accountId),
    ]);
  const showMw4 = !prefs.hiddenGames.includes("mw4");
  const showGta6 = !prefs.hiddenGames.includes("gta6");
  const visibleMc = MC_PACKS.filter((p) => !prefs.hiddenGames.includes(p.key));
  const mcSummaries = await Promise.all(
    visibleMc.map(async (pack) => {
      const book = await atmonsBook(db(), pack.key);
      const count = book
        ? tally(book.chapters, await atmonsDone(db(), accountId, book.pack.id, pack.key))
        : null;
      return { pack, book, count };
    }),
  );
  const gtaResult = completion(gta.counters);
  const gtaLines = gtaResult.lines.filter((l) => l.done).length;
  const trophies = earnedTrophies(gta.counters, gta.trophies).size;
  const { module: wanted } = await searchParams;
  const picked = MODULES.find((m) => m.id === wanted)?.id ?? "";

  const inModule = tasks.filter((t) =>
    picked === "projects" ? t.project && !t.gameKey : !picked || t.gameKey === picked,
  );
  // What you are doing first, then what is queued; priority, then the nearest due date.
  const open = inModule
    .filter((t) => t.status === "DOING" || t.status === "TODO")
    .sort(
      (a, b) =>
        Number(b.status === "DOING") - Number(a.status === "DOING") ||
        b.priority - a.priority ||
        (a.dueAt?.getTime() ?? Infinity) - (b.dueAt?.getTime() ?? Infinity),
    );
  const minutes = open.reduce((n, t) => n + (t.estimateMin ?? 0), 0);

  const done = new Set(camos.done);
  const states = evaluate(buildGraph(), done);
  const golds = WEAPONS.filter((w) => done.has(ref.gold(w.id))).length;
  const platinums = states.get(ref.platinumGate)?.have ?? 0;

  const phase = currentPhase(roadmap)?.phase;
  const projects = tasks.filter((t) => t.project && !t.gameKey);
  const projectsDone = projects.filter((t) => t.status === "DONE").length;

  return (
    <Shell accountId={accountId} socketToken={socketToken}>
      <PageHead
        kicker={
          <>
            <Today /> · {open.length} open{minutes > 0 && ` · ${minutes} min planned work`}
          </>
        }
        title="Your"
        accent="route"
      >
        <Link className="btn" href="/todo">
          Open quests
        </Link>
      </PageHead>
      <NowCard initial={nowState} tz={zone.tz} socketToken={socketToken} />
      <FriendsStrip accountId={accountId} seenAt={prefs.friendsSeenAt} />
      <nav className="tabs" aria-label="Modules">
        {MODULES.filter((m) => {
          if (m.id === "mw4") return showMw4;
          if (m.id === "gta6") return showGta6;
          if (MC_PACKS.some((p) => p.key === m.id)) {
            return !(prefs.hiddenGames as readonly string[]).includes(m.id);
          }
          return true;
        }).map((m) => (
          <Link
            key={m.id}
            href={m.id ? `/?module=${m.id}` : "/"}
            aria-current={picked === m.id ? "page" : undefined}
          >
            {m.label}
          </Link>
        ))}
      </nav>

      <HomeProposals initial={JSON.parse(JSON.stringify(proposals))} socketToken={socketToken} />
      <EvolutionSignals initial={evolution.map(toEvolutionView)} socketToken={socketToken} />

      <div className="section-head">
        <h2>
          Next <em>up</em>
        </h2>
        <Link href="/todo">All quests →</Link>
      </div>
      {open.length === 0 ? (
        <p className="empty">
          Nothing open{picked && " in this module"}. <Link href="/todo">Add a quest</Link> to start
          your route.
        </p>
      ) : (
        <ul className="rows">
          {open.slice(0, NEXT_UP).map((t) => (
            <li key={t.id} className={t.status === "DOING" ? "active" : undefined}>
              <span className="when">{t.estimateMin ? `${t.estimateMin} min` : "no estimate"}</span>
              <span className="what">
                <b>{t.title}</b>
                <small>
                  {[t.gameKey, t.project, t.dueAt && `due ${t.dueAt.toISOString().slice(0, 10)}`]
                    .filter(Boolean)
                    .join(" · ")}
                </small>
              </span>
              <span className={`tag ${t.status === "DOING" ? "on" : ""}`}>
                {t.status === "DOING" ? "Active" : "Queued"}
              </span>
            </li>
          ))}
        </ul>
      )}

      <div className="section-head">
        <h2>
          Overall <em>objectives</em>
        </h2>
        <Link href="/progress">Roadmap →</Link>
      </div>
      {showMw4 && (
        <Link className="objective" href="/camos">
          <div className="top">
            <span>
              <span className="eyebrow">COD MW4</span>
              <h3>Camo grind</h3>
            </span>
            <span className="figure">
              <b>{golds}</b>/ {WEAPONS.length} Gold
            </span>
          </div>
          <Meter n={golds} of={WEAPONS.length} />
          <p>
            {camoPack
              ? `${platinums} of ${GATES.harmonicBreak.count} Platinums toward Harmonic Break.`
              : "The camo pack is not loaded on this server yet."}
          </p>
        </Link>
      )}
      <div className="minor-objectives">
        {showGta6 && (
          <Link href="/gta6">
            <span className="eyebrow amber">
              {gtaLines} / {LINES.length} lines
            </span>
            <h3>GTA 6 to 100%</h3>
            <Meter n={gtaResult.percent} of={100} tone="amber" />
            <p>
              {gtaResult.percent}% complete, {trophies} of {TROPHIES.length} trophies.
            </p>
          </Link>
        )}
        {mcSummaries.map(({ pack, book, count }) => (
          <Link key={pack.key} href={pack.href}>
            <span className="eyebrow">
              {count
                ? `${count.done} / ${count.required} ${pack.kind === "vanilla" ? "advancements" : "quests"}`
                : "Not loaded"}
            </span>
            <h3>{pack.name}</h3>
            <Meter n={count?.done ?? 0} of={count?.required ?? 0} />
            <p>
              {book
                ? `${book.chapters.length} chapters, pack ${book.pack.version}.`
                : pack.kind === "vanilla"
                  ? "Vanilla advancements are not loaded on this server yet."
                  : "The quest book is not loaded on this server yet."}
            </p>
          </Link>
        ))}
        <Link href="/todo">
          <span className="eyebrow">
            {projectsDone} / {projects.length} quests
          </span>
          <h3>Your projects</h3>
          <Meter n={projectsDone} of={projects.length} />
          <p>
            {projects.length
              ? "Quests with a project and no game."
              : "Give a quest a project to track it here."}
          </p>
        </Link>
        {phase && (
          <Link href={`/progress?phase=${phase.id}`}>
            <span className="eyebrow terra">
              {doneCount(phase)} / {steps(phase).length} steps
            </span>
            <h3>Questline itself</h3>
            <Meter n={doneCount(phase)} of={steps(phase).length} tone="terra" />
            <p>{phase.name}.</p>
          </Link>
        )}
      </div>
    </Shell>
  );
}
