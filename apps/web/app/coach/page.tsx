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

export default async function Coach() {
  const { accountId, socketToken } = await signedIn();
  return (
    <Shell accountId={accountId} socketToken={socketToken}>
      <PageHead kicker="CS2 · weekly report" title="Your" accent="coach" />
      <PreviewNote phase="p6" />
      <dl className="stats">
        <div className="stat">
          <dt>Matches read</dt>
          <dd>11</dd>
        </div>
        <div className="stat">
          <dt>Win rate</dt>
          <dd className="green">55%</dd>
        </div>
        <div className="stat">
          <dt>Focus areas</dt>
          <dd className="amber">2</dd>
        </div>
      </dl>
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
