import Link from "next/link";
import { redirect } from "next/navigation";
import { asAccount } from "@questline/db";
import { db } from "@/lib/db";
import { currentAccountId } from "@/lib/session";
import {
  currentPhase,
  doneCount,
  gateOf,
  roadmap,
  steps,
  totals,
  type Line,
  type Phase,
  type StepStatus,
} from "@/lib/roadmap";
import { MastNav } from "@/components/MastNav";
import { ThemeToggle } from "@/components/ThemeToggle";

export const dynamic = "force-dynamic";

/** Same shapes as the task list's markers, so a status reads the same everywhere. */
function Mark({ status }: { status: StepStatus }) {
  return (
    <svg viewBox="0 0 20 20" fill="none" aria-hidden="true">
      {status === "done" && (
        <>
          <circle cx="10" cy="10" r="8" style={{ fill: "var(--gold)" }} />
          <path
            d="M6.2 10.3 L8.8 12.9 L13.8 7.4"
            stroke="#14212e"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </>
      )}
      {status === "doing" && (
        <>
          <circle
            cx="10"
            cy="10"
            r="7"
            style={{ fill: "var(--surface)", stroke: "var(--teal)" }}
            strokeWidth="1.6"
          />
          <path d="M10 3.8 A6.2 6.2 0 0 1 10 16.2 Z" style={{ fill: "var(--teal)" }} />
        </>
      )}
      {status === "waiting" && (
        <circle
          cx="10"
          cy="10"
          r="7"
          style={{ stroke: "var(--faint)" }}
          strokeWidth="1.6"
          strokeDasharray="2.6 2.6"
        />
      )}
      {status === "planned" && (
        <circle
          cx="10"
          cy="10"
          r="7"
          style={{ fill: "var(--surface)", stroke: "var(--ink)" }}
          strokeWidth="1.6"
        />
      )}
    </svg>
  );
}

const STATUS_TEXT: Record<StepStatus, string> = {
  done: "Done",
  doing: "In progress",
  waiting: "Waiting",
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
                {p === current && <span className="rm-chip doing">Current</span>}
              </span>
              <span className="wk">{p.weeks}</span>
            </span>
            <span className="bl">{p.blurb}</span>
            <span
              className="rm-bar"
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
      <div className="rm-card">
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
              <Mark status={i.status} />
              <span className="num">{i.id}</span>
              <span className="t">
                <span className="sr-only">{STATUS_TEXT[i.status]}: </span>
                {i.title}
                {(i.status === "doing" || i.status === "waiting") && (
                  <span className={`rm-chip ${i.status}`} aria-hidden="true">
                    {STATUS_TEXT[i.status]}
                  </span>
                )}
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
  const accountId = await currentAccountId();
  if (!accountId) redirect("/login");
  const account = await asAccount(db(), accountId, (tx) =>
    tx.account.findUniqueOrThrow({ where: { id: accountId }, select: { displayName: true } }),
  );
  const { phase: wanted } = await searchParams;
  const shown = roadmap.phases.find((p) => p.id === wanted);
  const cur = currentPhase(roadmap);
  const all = totals(roadmap);

  return (
    <>
      <header className="mast">
        <div className="mast-in">
          <span className="seal" role="img" aria-label="Questline" />
          <span className="name">Questline</span>
          <MastNav current="progress" />
          <span className="who">{account.displayName}</span>
          <ThemeToggle />
          <form action="/api/auth/logout" method="post">
            <button className="quiet">Sign out</button>
          </form>
        </div>
      </header>
      <main className="page prog">
        <h1>Roadmap</h1>
        <p className="summary">
          {cur
            ? `${cur.started ? "Now" : "Next"}: ${cur.phase.name}, ${doneCount(cur.phase)} of ${steps(cur.phase).length} steps done. `
            : "Every phase is done. "}
          All phases: {all.done} of {all.total}. Each phase ends on a green line: what you can use
          once it is reached. Updated {roadmap.updated}.
        </p>
        <nav className="rm-tabs" aria-label="Phases">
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
          {(["done", "doing", "waiting", "planned"] as const).map((s) => (
            <span key={s}>
              <Mark status={s} />
              {s === "waiting" ? "Waiting (you, or the reset)" : STATUS_TEXT[s]}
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
        <p className="foot">Questline {process.env.QUESTLINE_RELEASE}</p>
      </main>
    </>
  );
}
