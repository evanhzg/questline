import Link from "next/link";
import { Cs2Live } from "@/components/Cs2Live";
import { Cs2Matches } from "@/components/Cs2Matches";
import { steamIdOf } from "@/lib/cs2/account";
import { leetifyProfile } from "@/lib/cs2/clients";
import { envSources, loadCs2 } from "@/lib/cs2/ingest";
import { db } from "@/lib/db";
import { signedIn } from "@/lib/page";
import { PageHead } from "@/components/PageHead";
import { PreviewNote } from "@/components/Preview";
import { Shell } from "@/components/Shell";

export const dynamic = "force-dynamic";

const FOCUS = [
  {
    title: "Mid-round utility",
    body: "Half of your A-site executes went in without a jungle smoke. Learn two lineups before the next session.",
    drill: "Smoke lineups, 10 in a row",
  },
  {
    title: "Trade distance",
    body: "Your entry deaths are rarely traded. Stay within one angle of the first player in.",
    drill: "Paired retakes on a community server",
  },
];

const LEETIFY_RATINGS = [
  ["aim", "Aim"],
  ["utility", "Utility"],
  ["positioning", "Positioning"],
  ["clutch", "Clutch"],
  ["opening", "Opening"],
] as const;

export default async function Coach() {
  const { accountId, socketToken } = await signedIn();
  const src = envSources();
  const [cs2, steamId] = await Promise.all([
    loadCs2(db(), accountId, src),
    steamIdOf(db(), accountId),
  ]);
  // Leetify's rules: live, cached under 8 hours, never kept, with its mark and its numbers as given.
  const leetify = src.leetifyKey
    ? await leetifyProfile(src.leetifyKey, steamId).catch(() => null)
    : null;
  const withResult = cs2.matches.filter((m) => m.result);
  const wins = withResult.filter((m) => m.result === "win").length;
  return (
    <Shell accountId={accountId} socketToken={socketToken}>
      <Cs2Live socketToken={socketToken} />
      <PageHead kicker="CS2" title="Your" accent="coach" />
      <dl className="stats">
        <div className="stat">
          <dt>Matches read</dt>
          <dd>{cs2.matches.length}</dd>
        </div>
        <div className="stat">
          <dt>Win rate</dt>
          <dd className="green">
            {withResult.length ? `${Math.round((wins / withResult.length) * 100)}%` : "–"}
          </dd>
        </div>
        <div className="stat">
          <dt>FACEIT</dt>
          <dd className="amber">{cs2.faceit?.elo ?? "–"}</dd>
        </div>
      </dl>
      <div className="section-head">
        <h2>
          Recent <em>matches</em>
        </h2>
        {!cs2.steam.linked && <Link href="/settings#cs2">Link Steam matches →</Link>}
      </div>
      <Cs2Matches matches={cs2.matches} />
      {leetify && (
        <section className="leetify">
          <div className="section-head">
            <h2>
              Leetify <em>ratings</em>
            </h2>
            <a href={`https://leetify.com/app/profile/${steamId}`} rel="noreferrer" target="_blank">
              View on Leetify →
            </a>
          </div>
          <dl className="stats">
            {LEETIFY_RATINGS.filter(([k]) => leetify.rating[k] !== undefined).map(([k, label]) => (
              <div className="stat" key={k}>
                <dt>{label}</dt>
                <dd>{leetify.rating[k]}</dd>
              </div>
            ))}
            {leetify.ranks.premier !== null && (
              <div className="stat">
                <dt>Premier</dt>
                <dd className="amber">{leetify.ranks.premier}</dd>
              </div>
            )}
          </dl>
          <a className="leetify-mark" href="https://leetify.com/" rel="noreferrer" target="_blank">
            Data Provided by Leetify
          </a>
        </section>
      )}
      <div className="section-head">
        <h2>
          Weekly <em>report</em>
        </h2>
      </div>
      <PreviewNote phase="p6" />
      {FOCUS.map((f, i) => (
        <section className="focus" key={f.title}>
          <span className="eyebrow amber">Focus {i + 1}</span>
          <h2>{f.title}</h2>
          <p>{f.body}</p>
          <ul className="rows">
            <li>
              <span className="when">30 min</span>
              <span className="what">
                <b>{f.drill}</b>
              </span>
              <span className="tag">Drill</span>
            </li>
          </ul>
        </section>
      ))}
    </Shell>
  );
}
