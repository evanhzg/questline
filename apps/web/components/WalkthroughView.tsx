"use client";

// The default walkthrough (5.7): chapters and steps you open, search and filter. A step is done when
// all its quests are; checking it off marks the quests it still has open, by the same route a tap on
// /atmons uses, and never marks one not done. Progress follows your quest state, live.
//
// For you (5.10): the same view over your tailored walkthrough. Its "chapters" are runs of one chapter
// in your route's order; each item to bring says how many you hold; the AI's changes are marked, each
// with Undo, and the steps it added are marked done here, since they have no quest.
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useDeferredValue, useEffect, useRef, useState } from "react";
import type {
  BuildKind,
  ChangeRef,
  TailoredStep,
  TailoredWalkthrough,
  Walkthrough,
  WalkthroughChapter,
  WalkthroughStep,
} from "@questline/minecraft";
import { openSocket } from "@/lib/socket";
import {
  DEFAULT_FILTERS,
  DETAIL_ICON,
  DETAIL_LABEL,
  SOURCE_LABEL,
  chapterProgress,
  holding,
  missingQuests,
  overallProgress,
  questHref,
  questLabel,
  stepDone,
  visibleChapters,
  type Filters,
} from "@/lib/walkthrough";
import { buildHref, KIND_LABEL } from "@/lib/builds-view";
import { Mark } from "./Mark";

/** A build of the library, as a step lists it (5.8). */
export type StepBuild = { key: string; title: string; kind: BuildKind };

/** What For you shows besides its steps (5.10). */
export type TailoredExtras = Pick<TailoredWalkthrough, "skipped" | "counts"> & {
  goal: string;
  player: { name: string; at: string; inventory: boolean } | null;
};

function Meter({ n, of }: { n: number; of: number }) {
  return (
    <span className="meter" aria-hidden="true">
      <b style={{ width: `${of ? Math.min(100, (n / of) * 100) : 0}%` }} />
    </span>
  );
}

const minutes = (m: number) =>
  m >= 60 ? `${Math.floor(m / 60)} h ${m % 60 || ""}`.trim() : `${m} min`;

function Details({ details }: { details: WalkthroughStep["details"] }) {
  if (!details.length) return null;
  return (
    <ul className="wt-details">
      {details.map((d, i) => (
        <li key={i} className={`wt-detail ${d.kind}`}>
          <span className="wt-kind" aria-hidden="true">
            {DETAIL_ICON[d.kind]}
          </span>
          <span>
            <b>{DETAIL_LABEL[d.kind]}</b> {d.text}
            <small className="wt-source">{SOURCE_LABEL[d.source]}</small>
          </span>
        </li>
      ))}
    </ul>
  );
}

/** Undo one of the AI's changes, or mark a step it added done. */
type OnTailor = (ref: ChangeRef, action: "undo" | "finish") => void;

function UndoButton({
  refTo,
  onTailor,
  label,
}: {
  refTo: ChangeRef;
  onTailor?: OnTailor;
  label: string;
}) {
  if (!onTailor) return null;
  return (
    <button
      type="button"
      className="btn ghost small"
      aria-label={label}
      onClick={() => onTailor(refTo, "undo")}
    >
      Undo
    </button>
  );
}

function StepRow({
  step,
  chapterId,
  done,
  open,
  toggle,
  check,
  builds,
  onTailor,
}: {
  step: WalkthroughStep | TailoredStep;
  chapterId: string;
  done: Set<string>;
  open: boolean;
  toggle: () => void;
  check: (quests: string[]) => void;
  builds?: StepBuild[];
  onTailor?: OnTailor;
}) {
  const t = "tailor" in step ? step.tailor : undefined;
  const added = t?.added;
  const has = stepDone(step, done);
  const left = missingQuests(step, done).length;
  const panel = `wt-step-${step.id}`;
  return (
    <li className={has ? "done" : undefined} id={`step-${step.id}`}>
      {added ? (
        <button
          type="button"
          className="tick"
          aria-label={`${step.title}: mark done`}
          title="Mark this step done"
          onClick={() => onTailor?.(added.ref, "finish")}
        >
          <Mark kind="todo" />
        </button>
      ) : (
        <button
          type="button"
          className="tick"
          disabled={has || step.quests.length === 0}
          aria-label={
            has
              ? `${step.title}: done`
              : `${step.title}: mark ${left === 1 ? "the quest" : `${left} quests`} done`
          }
          title={has ? "Done" : "Mark the quests of this step done"}
          onClick={() => check(missingQuests(step, done))}
        >
          <Mark kind={has ? "done" : step.quests.length > left ? "doing" : "todo"} />
        </button>
      )}
      <button
        type="button"
        className="wt-open"
        aria-expanded={open}
        aria-controls={panel}
        onClick={toggle}
      >
        <span className="line-main">
          <b>{step.title}</b>
          <small>
            {[
              added ? "Added by the AI" : "",
              t?.moved ? "Moved by the AI" : "",
              step.optional ? "Optional" : "",
              t?.ready ? "You have what to bring" : "",
              t?.blocked ? "Waits on a quest off your route" : "",
              builds?.length ? `${builds.length} build${builds.length > 1 ? "s" : ""}` : "",
              added ? "" : `${step.quests.length - left} / ${step.quests.length} quests`,
              added ? "" : minutes(step.minutes),
            ]
              .filter(Boolean)
              .join(" · ")}
          </small>
        </span>
        <span className="wt-caret" aria-hidden="true">
          {open ? "−" : "+"}
        </span>
      </button>
      {open && (
        <div className="wt-body" id={panel}>
          {added && (
            <p className="hint wt-ai">
              Added for you by the AI: {added.reason}{" "}
              <UndoButton
                refTo={added.ref}
                onTailor={onTailor}
                label={`Undo: remove ${step.title}`}
              />
            </p>
          )}
          {t?.moved && (
            <p className="hint wt-ai">
              Moved here by the AI: {t.moved.reason}{" "}
              <UndoButton
                refTo={t.moved.ref}
                onTailor={onTailor}
                label={`Undo the move of ${step.title}`}
              />
            </p>
          )}
          {step.do.length > 0 && (
            <>
              <h4>Do</h4>
              <ul>
                {step.do.map((l, i) => (
                  <li key={i}>{l.optional ? `${l.text} (optional)` : l.text}</li>
                ))}
              </ul>
            </>
          )}
          {step.why.length > 0 && !added && (
            <>
              <h4>Why</h4>
              <ul>
                {step.why.map((w, i) => (
                  <li key={i}>{w}</li>
                ))}
              </ul>
            </>
          )}
          {step.bring.length > 0 && (
            <>
              <h4>Bring</h4>
              <ul>
                {step.bring.map((b, i) => {
                  const have = t?.have[i];
                  const words = holding(b.count, have);
                  const enough = have !== null && have !== undefined && have >= b.count;
                  return (
                    <li key={b.item} className={enough ? "done" : undefined}>
                      {enough ? "✓ " : ""}
                      {b.count > 1 ? `${b.count} × ` : ""}
                      {b.name}
                      {words && <small className="wt-source"> {words}</small>}
                    </li>
                  );
                })}
              </ul>
            </>
          )}
          <Details details={step.details} />
          {t && t.notes.length > 0 && (
            <ul className="wt-details">
              {t.notes.map((n) => (
                <li key={`${n.ref.proposal}:${n.ref.index}`} className={`wt-detail ${n.kind}`}>
                  <span className="wt-kind" aria-hidden="true">
                    {DETAIL_ICON[n.kind]}
                  </span>
                  <span>
                    <b>{DETAIL_LABEL[n.kind]}</b> {n.text}
                    <small className="wt-source">AI note, for you</small>{" "}
                    <UndoButton
                      refTo={n.ref}
                      onTailor={onTailor}
                      label={`Undo the note: ${n.text}`}
                    />
                  </span>
                </li>
              ))}
            </ul>
          )}
          {builds && builds.length > 0 && (
            <>
              <h4>Builds for this step</h4>
              <ul className="wt-builds">
                {builds.map((b) => (
                  <li key={b.key}>
                    <Link href={buildHref(b.key)}>{b.title}</Link>{" "}
                    <span className="tag">{KIND_LABEL[b.kind]}</span>
                  </li>
                ))}
              </ul>
            </>
          )}
          {step.quests.length > 0 && <h4>Quests</h4>}
          <ul className="wt-quests">
            {step.quests.map((q) => (
              <li key={q} className={done.has(q) ? "done" : undefined}>
                <Link href={questHref(chapterId, q)}>
                  {done.has(q) ? "✓ " : ""}
                  {questLabel(step, q)}
                </Link>
              </li>
            ))}
          </ul>
        </div>
      )}
    </li>
  );
}

export function WalkthroughView({
  walkthrough,
  initialDone,
  socketToken,
  builds = {},
  initialStep,
  tailored,
}: {
  walkthrough: Walkthrough;
  initialDone: string[];
  socketToken: string;
  /** The library's builds by the step where they pay off (5.8). */
  builds?: Record<string, StepBuild[]>;
  /** A step to open and show first, from ?step= (a build's "pays off at" link). */
  initialStep?: string;
  /** For you (5.10): `walkthrough` then holds the tailored segments; this is the rest of it. */
  tailored?: TailoredExtras;
}) {
  const router = useRouter();
  const startChapter = initialStep
    ? walkthrough.chapters.find((c) => c.steps.some((s) => s.id === initialStep))?.id
    : // For you opens its first run of steps: what to do now.
      tailored
      ? walkthrough.chapters[0]?.id
      : undefined;
  const [done, setDone] = useState(() => new Set(initialDone));
  const [query, setQuery] = useState("");
  const deferred = useDeferredValue(query);
  const [filters, setFilters] = useState<Filters>(DEFAULT_FILTERS);
  const [openChapters, setOpenChapters] = useState<Set<string>>(
    () => new Set(startChapter ? [startChapter] : []),
  );
  const [openSteps, setOpenSteps] = useState<Set<string>>(
    () => new Set(startChapter && initialStep ? [initialStep] : []),
  );

  useEffect(() => {
    if (startChapter && initialStep)
      document.getElementById(`step-${initialStep}`)?.scrollIntoView({ block: "start" });
  }, [startChapter, initialStep]);
  const [error, setError] = useState<string | null>(null);
  // Taps are sent one after another, so the server sees them in the order they were made.
  const queue = useRef(Promise.resolve());
  const pending = useRef(0);

  const reload = useCallback(async () => {
    try {
      const res = await fetch("/api/atmons", { cache: "no-store" });
      if (!res.ok) throw new Error(String(res.status));
      const body = (await res.json()) as { done: string[] };
      if (!pending.current) setDone(new Set(body.done));
    } catch {
      setError("Could not refresh your progress. Check your connection.");
    }
  }, []);

  useEffect(() => {
    const { socket, release } = openSocket(socketToken);
    const onChange = () => void reload();
    socket.on("progress.changed", onChange);
    return () => {
      socket.off("progress.changed", onChange);
      release();
    };
  }, [socketToken, reload]);

  /** Marks quests done, one request each; a quest already done is left as it is. */
  const check = (quests: string[]) => {
    if (!quests.length) return;
    setError(null);
    setDone((d) => new Set([...d, ...quests]));
    for (const quest of quests) {
      pending.current++;
      queue.current = queue.current.then(async () => {
        try {
          const res = await fetch("/api/atmons", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ quest, done: true }),
          });
          if (!res.ok) throw new Error(String(res.status));
        } catch {
          setError("That change was not saved. Check your connection and try again.");
        }
        if (--pending.current === 0) await reload();
      });
    }
  };

  /** Undoes one of the AI's changes, or marks a step it added done, then reads the page again. */
  const onTailor: OnTailor = (ref, action) => {
    setError(null);
    void (async () => {
      try {
        const res = await fetch("/api/atmons/tailor", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ proposal: ref.proposal, index: ref.index, action }),
        });
        if (!res.ok) throw new Error(String(res.status));
        router.refresh();
      } catch {
        setError("That change was not saved. Check your connection and try again.");
      }
    })();
  };

  const flip = (set: Set<string>, id: string) => {
    const next = new Set(set);
    if (!next.delete(id)) next.add(id);
    return next;
  };

  const searching = deferred.trim().length > 0;
  const shown = visibleChapters(walkthrough.chapters, deferred, done, filters);
  const total = overallProgress(walkthrough.chapters, done);
  const titles = new Map(walkthrough.chapters.map((c) => [c.id, c.title]));
  const setFilter = (patch: Partial<Filters>) => setFilters((f) => ({ ...f, ...patch }));

  const finder = (
    <>
      <div className="finder" role="search">
        <input
          type="search"
          aria-label="Search the walkthrough"
          placeholder="Search chapters, steps and notes"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <label className="by-points">
          <input
            type="checkbox"
            checked={filters.hideDone}
            onChange={(e) => setFilter({ hideDone: e.target.checked })}
          />
          Hide done steps
        </label>
        <label className="by-points">
          <input
            type="checkbox"
            checked={filters.showOptional}
            onChange={(e) => setFilter({ showOptional: e.target.checked })}
          />
          Show optional steps
        </label>
      </div>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </>
  );

  const list = (
    <>
      <p className="hint" aria-live="polite">
        {searching
          ? `${shown.reduce((n, v) => n + v.steps.length, 0)} steps in ${shown.length} chapters match.`
          : tailored
            ? `${tailored.counts.steps} steps, in the order of your route.`
            : `${walkthrough.counts.steps} steps in ${walkthrough.chapters.length} chapters, in the order to play them.`}
      </p>
      {shown.length === 0 && (
        <p className="summary">Nothing matches. Clear the search or the filters.</p>
      )}
      <ul className="lines wt-chapters">
        {shown.map(({ chapter, steps }) => (
          <ChapterRow
            key={chapter.id}
            chapter={chapter}
            steps={steps}
            done={done}
            // A search opens the chapters it found things in.
            open={searching || openChapters.has(chapter.id)}
            toggle={() => setOpenChapters((s) => flip(s, chapter.id))}
            openSteps={openSteps}
            toggleStep={(id) => setOpenSteps((s) => flip(s, id))}
            check={check}
            titles={titles}
            builds={builds}
            onTailor={tailored ? onTailor : undefined}
          />
        ))}
      </ul>
    </>
  );

  if (tailored) {
    // Steps still to do, live: checking one off here takes it off the count.
    const all = walkthrough.chapters.flatMap((c) => c.steps);
    const togo = all.filter((s) => !s.optional && !stepDone(s, done));
    const left = togo.reduce((n, s) => n + s.minutes, 0);
    return (
      <>
        <dl className="stats">
          <div className="stat">
            <dt>Steps to go</dt>
            <dd>{togo.length}</dd>
          </div>
          <div className="stat">
            <dt>About</dt>
            <dd>{minutes(left)}</dd>
          </div>
          <div className="stat">
            <dt>AI changes</dt>
            <dd>{tailored.counts.ai}</dd>
          </div>
          <div className="stat">
            <dt>Pack</dt>
            <dd className="mono">{walkthrough.packVersion ?? "?"}</dd>
          </div>
        </dl>
        <p className="hint">
          Your route to {tailored.goal}, in the order to play it: {tailored.counts.done} steps done
          {tailored.counts.outside > 0
            ? `, ${tailored.counts.outside} outside your goal or set aside (in Default)`
            : ""}
          .{" "}
          {tailored.player
            ? tailored.player.inventory
              ? `What to bring is checked against what ${tailored.player.name} holds (inventory and ender chest, as Questline Link last reported).`
              : `${tailored.player.name} does not share their inventory, so what to bring is not checked.`
            : "Link your Minecraft player (Settings) to check what to bring against your inventory."}
        </p>
        {finder}
        {list}
        {tailored.skipped.length > 0 && (
          <section className="wt-skipped" aria-label="Skipped for you">
            <h3>Skipped for you ({tailored.skipped.length})</h3>
            <p className="hint">
              The AI took these out of your route here only: their quests stay on your route, in /ql
              next and in the quest book.
            </p>
            <ul className="lines">
              {tailored.skipped.map(({ step, ref, reason }) => (
                <li key={step.id}>
                  <span className="line-main">
                    <b>{step.title}</b>
                    <small>{reason}</small>
                  </span>
                  <button
                    type="button"
                    className="btn ghost small"
                    aria-label={`Show ${step.title} again`}
                    onClick={() => onTailor(ref, "undo")}
                  >
                    Show again
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}
      </>
    );
  }

  return (
    <>
      <dl className="stats">
        <div className="stat">
          <dt>Steps done</dt>
          <dd>
            {total.done} / {total.total}
          </dd>
          <Meter n={total.done} of={total.total} />
        </div>
        <div className="stat">
          <dt>Chapters done</dt>
          <dd>
            {total.chaptersDone} / {walkthrough.chapters.length}
          </dd>
        </div>
        <div className="stat">
          <dt>Pack</dt>
          <dd className="mono">{walkthrough.packVersion ?? "?"}</dd>
        </div>
      </dl>
      {finder}
      {list}
    </>
  );
}

function ChapterRow({
  chapter,
  steps,
  done,
  open,
  toggle,
  openSteps,
  toggleStep,
  check,
  titles,
  builds,
  onTailor,
}: {
  onTailor?: OnTailor;
  builds: Record<string, StepBuild[]>;
  titles: Map<string, string>;
  chapter: WalkthroughChapter;
  steps: WalkthroughStep[];
  done: Set<string>;
  open: boolean;
  toggle: () => void;
  openSteps: Set<string>;
  toggleStep: (id: string) => void;
  check: (quests: string[]) => void;
}) {
  const p = chapterProgress(chapter, done);
  const complete = p.total > 0 && p.done === p.total;
  const panel = `wt-chapter-${chapter.id}`;
  return (
    <li className={complete ? "done" : undefined}>
      <span className="tick" aria-hidden="true">
        <Mark kind={complete ? "done" : p.done + p.optionalDone > 0 ? "doing" : "todo"} />
      </span>
      <button
        type="button"
        className="wt-open line-open"
        aria-expanded={open}
        aria-controls={panel}
        onClick={toggle}
      >
        <span className="line-main">
          <b>{chapter.title}</b>
          <small>
            {[
              chapter.subtitle,
              p.optional ? `${p.optional} optional` : "",
              minutes(chapter.minutes),
            ]
              .filter(Boolean)
              .join(" · ")}
          </small>
        </span>
        <span className="line-figures">
          <span className="mono">
            {p.done} / {p.total}
          </span>
          <Meter n={p.done} of={p.total} />
        </span>
      </button>
      {open && (
        <div className="wt-chapter" id={panel}>
          {chapter.intro && <p className="summary">{chapter.intro}</p>}
          {chapter.needs.length > 0 && (
            <p className="hint">
              Needs quests from: {chapter.needs.map((n) => titles.get(n) ?? n).join(", ")}
            </p>
          )}
          <Details details={chapter.details} />
          {steps.length === 0 ? (
            <p className="hint">No steps to show with these filters.</p>
          ) : (
            <ul className="lines wt-steps">
              {steps.map((s) => (
                <StepRow
                  key={s.id}
                  step={s}
                  // A run of For you knows its chapter in the book.
                  chapterId={"chapterId" in chapter ? String(chapter.chapterId) : chapter.id}
                  done={done}
                  open={openSteps.has(s.id)}
                  toggle={() => toggleStep(s.id)}
                  check={check}
                  builds={builds[s.id]}
                  onTailor={onTailor}
                />
              ))}
            </ul>
          )}
        </div>
      )}
    </li>
  );
}
