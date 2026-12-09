import Link from "next/link";
import { Mark, type MarkKind } from "@/components/Mark";
import { PageHead } from "@/components/PageHead";
import { Shell } from "@/components/Shell";
import { signedIn } from "@/lib/page";
import {
  currentPhase,
  doneCount,
  gateOf,
  howOf,
  phaseStatus,
  releaseOf,
  roadmap,
  steps,
  totals,
  type Line,
  type Phase,
  type PhaseStatus,
  type StepStatus,
} from "@/lib/roadmap";

export const dynamic = "force-dynamic";

/** Same shapes as the quest list's marks, so a status reads the same everywhere. */
const MARK: Record<StepStatus, MarkKind> = {
  done: "done",
  doing: "doing",
  waiting: "dashed",
  standby: "paused",
  planned: "todo",
};

const STATUS_TEXT: Record<StepStatus, string> = {
  done: "Done",
  doing: "In progress",
  waiting: "Waiting",
  standby: "On standby",
  planned: "Planned",
};

const PHASE_ICON: Record<PhaseStatus, string> = {
  done: "M4.5 10.5 8.5 14.5 15.5 6",
  doing: "M7 4.5 15 10 7 15.5Z",
  standby: "M7.5 5v10M12.5 5v10",
  planned: "M10 4.5v5.5l3.5 2",
};
const PHASE_TEXT: Record<PhaseStatus, string> = {
  done: "done",
  doing: "in progress",
  standby: "on standby",
  planned: "planned",
};

/** The phase button's icon, in the button's colour. */
function PhaseIcon({ status }: { status: PhaseStatus }) {
  return (
    <svg className="ph-icon" viewBox="0 0 20 20" fill="none" aria-hidden="true">
      {status === "planned" && (
        <circle cx="10" cy="10" r="7" stroke="currentColor" strokeWidth="1.6" />
      )}
      <path
        d={PHASE_ICON[status]}
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
        fill={status === "doing" ? "currentColor" : "none"}
      />
    </svg>
  );
}

function Flag({ line }: { line: Line }) {
  return <span className="st">{line.state === "reached" ? "Reached" : "Not yet"}</span>;
}

function Overview({ current }: { current: Phase | undefined }) {
  return (
    <>
      {roadmap.phases.map((p) => {
        const gate = gateOf(p);
        const n = steps(p).length;
        const d = doneCount(p);
        return (
          <Link key={p.id} className="rm-phase" href={`/progress?phase=${p.id}`}>
            <span className="top">
              <span className="nm">
                {p.name}
                {p === current && <span className="tag boxed">Current</span>}
              </span>
              <span className="wk">{p.weeks}</span>
            </span>
            <span className="bl">{p.blurb}</span>
            <span
              className="meter"
              role="progressbar"
              aria-label={`${p.name}: ${d} of ${n} steps done`}
              aria-valuemin={0}
              aria-valuemax={n}
              aria-valuenow={d}
            >
              <b style={{ width: `${Math.round((d / n) * 100)}%` }} />
            </span>
            <span className="ct">
              {d} of {n} steps done
            </span>
            {gate && (
              <span className={`rm-gate ${gate.state}`}>
                <Flag line={gate} />
                {gate.label}
              </span>
            )}
          </Link>
        );
      })}
    </>
  );
}

function PhaseDetail({ phase }: { phase: Phase }) {
  return (
    <>
      <div className="rm-head">
        <h2>{phase.name}</h2>
        <p>
          {phase.weeks}. {phase.blurb}
        </p>
      </div>
      <div>
        {phase.items.map((i) =>
          i.kind === "line" ? (
            <div key={i.label} className={`rm-line ${i.level} ${i.state}`}>
              <span className="lab">
                <Flag line={i} />
                {i.label}
              </span>
            </div>
          ) : (
            <div key={i.id} className={`rm-step ${i.status}`}>
              <Mark kind={MARK[i.status]} />
              <span className="num">{i.id}</span>
              <span className="t">
                <span className="sr-only">{STATUS_TEXT[i.status]}: </span>
                {i.title}
                {howOf(i) && <span className="how">{howOf(i)}</span>}
                {(i.status === "doing" || i.status === "waiting" || i.status === "standby") && (
                  <span className="tag boxed" aria-hidden="true">
                    {STATUS_TEXT[i.status]}
                  </span>
                )}
                {releaseOf(i) && <span className="tag boxed">v{releaseOf(i)}</span>}
                {i.note && <span className="note">{i.note}</span>}
              </span>
            </div>
          ),
        )}
      </div>
    </>
  );
}

export default async function Progress({
  searchParams,
}: {
  searchParams: Promise<{ phase?: string }>;
}) {
  const { accountId, socketToken } = await signedIn();
  const { phase: wanted } = await searchParams;
  const cur = currentPhase(roadmap);
  // Opens on the phase under way; "?phase=overview" is the list of every phase.
  const shown =
    wanted === "overview" ? undefined : (roadmap.phases.find((p) => p.id === wanted) ?? cur?.phase);
  const all = totals(roadmap);

  return (
    <Shell accountId={accountId} socketToken={socketToken}>
      <PageHead
        kicker={`${all.done} of ${all.total} steps · updated ${roadmap.updated}`}
        title="The"
        accent="roadmap"
      />
      <p className="summary">
        {cur
          ? `${cur.started ? "Now" : "Next"}: ${cur.phase.name}, ${doneCount(cur.phase)} of ${steps(cur.phase).length} steps done. `
          : "Every phase is done. "}
        Each phase ends on a green line: what you can use once it is reached.
      </p>
      <nav className="tabs" aria-label="Phases">
        <Link href="/progress?phase=overview" aria-current={shown ? undefined : "page"}>
          Overview
        </Link>
        {roadmap.phases.map((p) => (
          <Link
            key={p.id}
            href={`/progress?phase=${p.id}`}
            aria-current={p === shown ? "page" : undefined}
            className={`ph ${phaseStatus(p)}${p === cur?.phase ? " cur" : ""}`}
            title={`${p.name}: ${PHASE_TEXT[phaseStatus(p)]}`}
          >
            <PhaseIcon status={phaseStatus(p)} />
            {p.id.toUpperCase()}
          </Link>
        ))}
      </nav>
      <div className="rm-legend" aria-hidden="true">
        {(["done", "doing", "waiting", "standby", "planned"] as const).map((x) => (
          <span key={x}>
            <Mark kind={MARK[x]} />
            {x === "waiting" ? "Waiting (you, or the reset)" : STATUS_TEXT[x]}
          </span>
        ))}
        <span>
          <i />
          Usable milestone, reached
        </span>
        <span>
          <i className="p" />
          Not reached yet
        </span>
      </div>
      {shown ? <PhaseDetail phase={shown} /> : <Overview current={cur?.phase} />}
    </Shell>
  );
}
