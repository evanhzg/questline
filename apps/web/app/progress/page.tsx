import Link from "next/link";
import { Mark, type MarkKind } from "@/components/Mark";
import { PageHead } from "@/components/PageHead";
import { Shell } from "@/components/Shell";
import { signedIn } from "@/lib/page";
import {
  currentPhase,
  doneCount,
  gateOf,
  releaseOf,
  roadmap,
  steps,
  totals,
  type Line,
  type Phase,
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
  const shown = roadmap.phases.find((p) => p.id === wanted);
  const cur = currentPhase(roadmap);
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
        <Link href="/progress" aria-current={shown ? undefined : "page"}>
          Overview
        </Link>
        {roadmap.phases.map((p) => (
          <Link
            key={p.id}
            href={`/progress?phase=${p.id}`}
            aria-current={p === shown ? "page" : undefined}
            className={p === cur?.phase ? "cur" : undefined}
            title={p.name}
          >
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
