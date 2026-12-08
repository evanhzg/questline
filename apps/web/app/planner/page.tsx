import { signedIn } from "@/lib/page";
import { PageHead } from "@/components/PageHead";
import { PreviewNote } from "@/components/Preview";
import { Shell } from "@/components/Shell";

export const dynamic = "force-dynamic";

const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri"];
const BLOCKS = [
  { at: "18:00 – 18:30", name: "Work wrap-up", note: "Calendar event", state: "Fixed" },
  { at: "18:30 – 19:00", name: "Dinner and reset", note: "Calendar event", state: "Fixed" },
  { at: "19:00 – 19:30", name: "Rifle longshots", note: "COD MW4 · 30 min", state: "Active" },
  { at: "19:30 – 20:00", name: "Platinum prerequisite", note: "Proposed", state: "Proposed" },
  { at: "20:00 – 20:30", name: "Exploration sweep", note: "GTA 6 · solo", state: "Queued" },
  { at: "20:30 – 21:00", name: "Smoke lineups drill", note: "CS2 · solo", state: "Queued" },
];
const LOOK: Record<string, [row: string, tag: string]> = {
  Fixed: ["fixed", ""],
  Active: ["active", "on"],
  Proposed: ["proposed", "warn"],
  Queued: ["", ""],
};

export default async function Planner() {
  const { accountId, socketToken } = await signedIn();
  return (
    <Shell accountId={accountId} socketToken={socketToken}>
      <PageHead kicker="Half-hour blocks" title="Weekly" accent="planner">
        <button className="btn" disabled>
          Re-pack day
        </button>
      </PageHead>
      <PreviewNote phase="p3" />
      <div className="tabs" role="group" aria-label="Day">
        {DAYS.map((d, i) => (
          <button key={d} aria-pressed={i === 0} disabled={i > 0}>
            {d}
          </button>
        ))}
      </div>
      <dl className="stats">
        <div className="stat">
          <dt>Available window</dt>
          <dd className="green">2h 30m</dd>
        </div>
        <div className="stat">
          <dt>Fixed events</dt>
          <dd>2 blocks</dd>
        </div>
        <div className="stat">
          <dt>Check-in</dt>
          <dd className="amber">On pace</dd>
        </div>
      </dl>
      <div className="section-head">
        <h2>
          30-minute <em>blocks</em>
        </h2>
        <span className="mono">18:00 – 21:00</span>
      </div>
      <ul className="rows">
        {BLOCKS.map((b) => (
          <li key={b.at} className={LOOK[b.state]![0] || undefined}>
            <span className="when">{b.at}</span>
            <span className="what">
              <b>{b.name}</b>
              <small>{b.note}</small>
            </span>
            <span className={`tag ${LOOK[b.state]![1]}`}>{b.state}</span>
          </li>
        ))}
      </ul>
    </Shell>
  );
}
