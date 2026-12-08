import Link from "next/link";
import {
  CHECKLIST_SCREEN,
  completion,
  earnedTrophies,
  GRADES,
  GROUPS,
  LINES,
  TROPHIES,
  type GroupId,
  type Line,
  type Trophy,
} from "@questline/gta6";
import { Mark } from "@/components/Mark";
import { PageHead } from "@/components/PageHead";
import { Shell } from "@/components/Shell";
import { db } from "@/lib/db";
import { gta6State } from "@/lib/gta6";
import { signedIn } from "@/lib/page";

export const dynamic = "force-dynamic";

const GRADE_NAME = { platinum: "Platinum", gold: "Gold", silver: "Silver", bronze: "Bronze" };
const CHARACTER = { jason: "Jason only", lucia: "Lucia only" };

const money = (n: number) => `$${n.toLocaleString("en-US")}`;
const amount = (line: Line, n: number) =>
  line.unit === "dollars" ? money(n) : n.toLocaleString("en-US");
/** Points to one decimal, rounded down so a line never shows full before it is. */
const points = (n: number) => String(Math.floor(n * 10 + 1e-9) / 10);

function Meter({ n, of }: { n: number; of: number }) {
  return (
    <div className="meter" aria-hidden="true">
      <b style={{ width: `${Math.min(100, (n / of) * 100)}%` }} />
    </div>
  );
}

function Checklist({ result }: { result: ReturnType<typeof completion> }) {
  const progress = new Map(result.lines.map((l) => [l.id, l]));
  return (
    <>
      {(Object.keys(GROUPS) as GroupId[]).map((group) => {
        const { points: have, max } = result.groups[group];
        return (
          <section key={group}>
            <div className="section-head">
              <h2>{GROUPS[group]}</h2>
              <span className="mono">
                {points(have)} / {max} points
              </span>
            </div>
            <ul className="lines">
              {LINES.filter((l) => l.group === group).map((line) => {
                const p = progress.get(line.id)!;
                const count =
                  line.unit === "story"
                    ? p.done
                      ? "Finished"
                      : "Not finished"
                    : `${amount(line, p.have)} / ${amount(line, line.target)}`;
                return (
                  <li key={line.id} className={p.done ? "done" : undefined}>
                    <Mark kind={p.done ? "done" : p.have > 0 ? "doing" : "todo"} />
                    <div className="line-main">
                      <b>{line.name}</b>
                      <small>
                        {line.total !== undefined && line.total > line.target
                          ? `${amount(line, line.total)} exist. `
                          : ""}
                        {line.notes?.join(" ")}
                      </small>
                    </div>
                    <div className="line-figures">
                      <span className="mono">{count}</span>
                      <Meter n={p.have} of={line.target} />
                      <small>
                        {points(p.points)} / {line.weight} {line.weight === 1 ? "point" : "points"}
                      </small>
                    </div>
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}
      <p className="hint">
        In game: {CHECKLIST_SCREEN.path}. It opens once the story ends. These lines and weights come
        from guides, and a half-done line is assumed to count in part: where the game disagrees, the
        game is right.
      </p>
    </>
  );
}

function TrophyBody({ trophy }: { trophy: Trophy }) {
  return (
    <span className="line-main">
      <b>{trophy.name}</b>
      <small>
        {trophy.text}
        {trophy.character ? ` (${CHARACTER[trophy.character]})` : ""}.
        {trophy.notes ? ` ${trophy.notes.join(" ")}` : ""}
      </small>
    </span>
  );
}

function Trophies({ earned, counters }: { earned: Set<string>; counters: Record<string, number> }) {
  return (
    <>
      {GRADES.map((grade) => {
        const list = TROPHIES.filter((t) => t.grade === grade);
        const lineOf = (id: string) => LINES.find((l) => l.id === id)!;
        return (
          <section key={grade}>
            <div className="section-head">
              <h2>{GRADE_NAME[grade]}</h2>
              <span className="mono">
                {list.filter((t) => earned.has(t.id)).length} / {list.length}
              </span>
            </div>
            <ul className="lines">
              {list.map((t) => {
                const has = earned.has(t.id);
                const shared = t.counts && lineOf(t.counts.line);
                return (
                  <li key={t.id} className={has ? "done" : undefined}>
                    <Mark kind={has ? "done" : "todo"} />
                    {t.hidden && !has ? (
                      // Hidden in game until earned, as many give the story away.
                      <details className="spoiler">
                        <summary>
                          <b>Hidden trophy</b>
                          <small>Tap to reveal. It may spoil the story.</small>
                        </summary>
                        <TrophyBody trophy={t} />
                      </details>
                    ) : (
                      <TrophyBody trophy={t} />
                    )}
                    {t.counts && shared && !has && (
                      <div className="line-figures">
                        <span className="mono">
                          {amount(shared, Math.min(counters[shared.id] ?? 0, t.counts.target))} /{" "}
                          {amount(shared, t.counts.target)}
                        </span>
                        <Meter n={counters[shared.id] ?? 0} of={t.counts.target} />
                        <small>{shared.name}</small>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}
    </>
  );
}

export default async function Gta6({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const { accountId, socketToken } = await signedIn();
  const { counters, trophies } = await gta6State(db(), accountId);
  const { tab } = await searchParams;
  const showTrophies = tab === "trophies";
  const result = completion(counters);
  const earned = earnedTrophies(counters, trophies);
  const done = result.lines.filter((l) => l.done).length;

  return (
    <Shell accountId={accountId} socketToken={socketToken}>
      <PageHead kicker="Module · GTA 6" title="Road to" accent="100%" />
      <dl className="stats">
        <div className="stat">
          <dt>Completion</dt>
          <dd className="green">{result.percent}%</dd>
        </div>
        {(Object.keys(GROUPS) as GroupId[]).map((g) => (
          <div className="stat" key={g}>
            <dt>{GROUPS[g]}</dt>
            <dd>
              {points(result.groups[g].points)} / {result.groups[g].max}
            </dd>
          </div>
        ))}
      </dl>
      {done === 0 && result.percent === 0 && (
        <p className="summary">
          Nothing is counted yet. Marking your progress arrives with the next step, 2.3.
        </p>
      )}
      <nav className="tabs" aria-label="Lists">
        <Link href="/gta6" aria-current={showTrophies ? undefined : "page"}>
          Checklist{" "}
          <span className="n">
            {done}/{LINES.length}
          </span>
        </Link>
        <Link href="/gta6?tab=trophies" aria-current={showTrophies ? "page" : undefined}>
          Trophies{" "}
          <span className="n">
            {earned.size}/{TROPHIES.length}
          </span>
        </Link>
      </nav>
      {showTrophies ? (
        <Trophies earned={earned} counters={counters} />
      ) : (
        <Checklist result={result} />
      )}
    </Shell>
  );
}
