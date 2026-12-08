"use client";

// The GTA 6 checklist and trophies: tap a square to mark, tap a line to count it. The 100% figure and
// the trophies that follow from the counters come from the pack's rules, so they move as you tap.
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  CHECKLIST_SCREEN,
  completion,
  earnedTrophies,
  GRADES,
  GROUPS,
  LINES,
  maxCount,
  ref,
  TROPHIES,
  type GroupId,
  type Line,
  type LineProgress,
  type Trophy,
} from "@questline/gta6";
import type { PendingReading } from "@/lib/readings";
import { openSocket } from "@/lib/socket";
import { Mark } from "./Mark";
import { Readings, type Describe } from "./Readings";
import { ScreenshotReader } from "./ScreenshotReader";

export type Gta6State = { counters: Record<string, number>; trophies: string[] };
type Change = { ref: string } & ({ delta: number } | { count: number } | { done: boolean });

const GRADE_NAME = { platinum: "Platinum", gold: "Gold", silver: "Silver", bronze: "Bronze" };
const CHARACTER = { jason: "Jason only", lucia: "Lucia only" };
const FILTERS = { all: "All", todo: "Not done", started: "Started", done: "Done" };
type Filter = keyof typeof FILTERS;

/** What the buttons add. Dollar lines run into the hundred thousands. */
const STEPS = { count: [-1, 1, 5, 10], dollars: [-1_000, 1_000, 10_000, 50_000] };
/** On an open line, these keys press the buttons above, in order. */
const STEP_KEYS = ["-", "1", "5", "0"];

const money = (n: number) => `$${n.toLocaleString("en-US")}`;
const amount = (line: Line, n: number) =>
  line.unit === "dollars" ? money(n) : n.toLocaleString("en-US");
/** Points to one decimal, rounded down so a line never shows full before it is. */
const points = (n: number) => String(Math.floor(n * 10 + 1e-9) / 10);

const LINE_REF = ref.line("");
const TROPHY_REF = ref.trophy("");
const lineById = new Map(LINES.map((l) => [l.id, l]));

/** What a field read from a screenshot would change, against the counters and trophies now. */
const describeGta6 =
  (counters: Record<string, number>, earned: Set<string>): Describe =>
  (f) => {
    const same = { changes: false, lower: false };
    if (f.ref.startsWith(TROPHY_REF)) {
      return earned.has(f.ref.slice(TROPHY_REF.length))
        ? { text: "earned, already earned", ...same }
        : { text: "earned", changes: true, lower: false };
    }
    const line = lineById.get(f.ref.slice(LINE_REF.length));
    if (!line) return { text: "not in the pack", ...same };
    const have = counters[line.id] ?? 0;
    if (f.count !== undefined) {
      const read = `${amount(line, f.count)} / ${amount(line, line.target)}`;
      if (f.count === have) return { text: `${read}, as now`, ...same };
      return { text: `${read}, now ${amount(line, have)}`, changes: true, lower: f.count < have };
    }
    const word = line.unit === "story" ? "finished" : "done";
    return have >= line.target
      ? { text: `${word}, already ${word}`, ...same }
      : { text: word, changes: true, lower: false };
  };

const passes = (filter: Filter, done: boolean, started: boolean) =>
  filter === "all" ||
  (filter === "done" && done) ||
  (filter === "todo" && !done) ||
  (filter === "started" && started && !done);

function Meter({ n, of }: { n: number; of: number }) {
  return (
    <span className="meter" aria-hidden="true">
      <b style={{ width: `${Math.min(100, (n / of) * 100)}%` }} />
    </span>
  );
}

/** The number as the game shows it. Saves on Enter or when focus leaves. */
function Exact({ line, have, send }: { line: Line; have: number; send: (c: Change) => void }) {
  const [draft, setDraft] = useState(String(have));
  useEffect(() => setDraft(String(have)), [have]);
  const commit = () => {
    const value = Number(draft.replace(/[$,\s]/g, ""));
    if (draft.trim() === "" || !Number.isInteger(value) || value < 0) return setDraft(String(have));
    const count = Math.min(value, maxCount(line));
    setDraft(String(count));
    if (count !== have) send({ ref: ref.line(line.id), count });
  };
  return (
    <label className="exact">
      In game
      <input
        type="text"
        inputMode="numeric"
        aria-label={`${line.name}: number shown in game`}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onFocus={(e) => e.target.select()}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") commit();
          // Digits typed here are the number, not the step shortcuts.
          e.stopPropagation();
          if (e.key === "Escape") setDraft(String(have));
        }}
      />
    </label>
  );
}

function LineRow({
  line,
  progress,
  open,
  group,
  onOpen,
  send,
}: {
  line: Line;
  progress: LineProgress;
  open: boolean;
  /** Shown when the list is not split by group. */
  group?: string;
  onOpen: () => void;
  send: (c: Change) => void;
}) {
  const { have, done } = progress;
  const story = line.unit === "story";
  const steps = story ? [] : STEPS[line.unit === "dollars" ? "dollars" : "count"];
  const step = (delta: number) => {
    if ((delta < 0 && have === 0) || (delta > 0 && have >= maxCount(line))) return;
    send({ ref: ref.line(line.id), delta });
  };
  const count = story
    ? done
      ? "Finished"
      : "Not finished"
    : `${amount(line, have)} / ${amount(line, line.target)}`;
  const about = [
    group,
    line.total !== undefined && line.total > line.target
      ? `${amount(line, line.total)} exist.`
      : "",
    line.notes?.join(" "),
  ].filter(Boolean);

  return (
    <li
      className={`${done ? "done" : ""}${open ? " open" : ""}`}
      onKeyDown={(e) => {
        const delta = steps[STEP_KEYS.indexOf(e.key)];
        if (!open || delta === undefined || e.ctrlKey || e.metaKey || e.altKey) return;
        e.preventDefault();
        step(delta);
      }}
    >
      <button
        type="button"
        className="tick"
        aria-pressed={done}
        aria-label={`${line.name}: mark ${done ? "not done" : "done"}`}
        title={done ? "Tap to undo" : "Tap to mark done"}
        onClick={() => send({ ref: ref.line(line.id), done: !done })}
      >
        <Mark kind={done ? "done" : have > 0 ? "doing" : "todo"} />
      </button>
      <button type="button" className="line-open" aria-expanded={open} onClick={onOpen}>
        <span className="line-main">
          <b>{line.name}</b>
          <small>{about.join(" ")}</small>
        </span>
        <span className="line-figures">
          <span className="mono">{count}</span>
          <Meter n={have} of={line.target} />
          <small>
            {points(progress.points)} / {line.weight} {line.weight === 1 ? "point" : "points"}
          </small>
        </span>
      </button>
      {open && (
        <div className="line-controls">
          {story ? (
            <button
              type="button"
              className="btn"
              onClick={() => send({ ref: ref.line(line.id), done: !done })}
            >
              {done ? "Mark story not finished" : "Mark story finished"}
            </button>
          ) : (
            <>
              <Exact line={line} have={have} send={send} />
              {steps.map((d) => (
                <button
                  key={d}
                  type="button"
                  className="step"
                  aria-label={`${line.name}: ${d > 0 ? "add" : "take back"} ${amount(line, Math.abs(d))}`}
                  disabled={d < 0 ? have === 0 : have >= maxCount(line)}
                  onClick={() => step(d)}
                >
                  {d > 0 ? "+" : "−"}
                  {amount(line, Math.abs(d))}
                </button>
              ))}
            </>
          )}
        </div>
      )}
    </li>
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

function TrophyRow({
  trophy,
  has,
  proven,
  counted,
  send,
}: {
  trophy: Trophy;
  has: boolean;
  /** The counters already show it, so there is nothing to mark or unmark. */
  proven: boolean;
  counted: number;
  send: (c: Change) => void;
}) {
  const shared = trophy.counts && LINES.find((l) => l.id === trophy.counts!.line);
  const concealed = trophy.hidden && !has;
  // A concealed trophy's name must not slip out through its button.
  const name = concealed ? "Hidden trophy" : trophy.name;
  return (
    <li className={has ? "done" : undefined}>
      <button
        type="button"
        className="tick"
        aria-pressed={has}
        aria-label={`${name}: mark ${has ? "not earned" : "earned"}`}
        title={proven ? "Earned from your counters" : has ? "Tap to undo" : "Tap to mark earned"}
        disabled={proven}
        onClick={() => send({ ref: ref.trophy(trophy.id), done: !has })}
      >
        <Mark kind={has ? "done" : "todo"} />
      </button>
      {concealed ? (
        // Hidden in game until earned, as many give the story away.
        <details className="spoiler">
          <summary>
            <b>Hidden trophy</b>
            <small>Tap to reveal. It may spoil the story.</small>
          </summary>
          <TrophyBody trophy={trophy} />
        </details>
      ) : (
        <TrophyBody trophy={trophy} />
      )}
      {trophy.counts && shared && !has && (
        <span className="line-figures">
          <span className="mono">
            {amount(shared, Math.min(counted, trophy.counts.target))} /{" "}
            {amount(shared, trophy.counts.target)}
          </span>
          <Meter n={counted} of={trophy.counts.target} />
          <small>{shared.name}</small>
        </span>
      )}
    </li>
  );
}

export function Gta6Tracker({
  initial,
  readings,
  tab,
  socketToken,
}: {
  initial: Gta6State;
  /** Screenshots read and waiting for a decision. */
  readings: PendingReading[];
  tab: "checklist" | "trophies";
  socketToken: string;
}) {
  const [state, setState] = useState(initial);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [byPoints, setByPoints] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const search = useRef<HTMLInputElement>(null);
  // Taps are sent one after another, so the server sees them in the order they were made.
  const queue = useRef(Promise.resolve());
  const pending = useRef(0);

  const reload = useCallback(async () => {
    try {
      const res = await fetch("/api/gta6", { cache: "no-store" });
      if (!res.ok) throw new Error(String(res.status));
      const body = (await res.json()) as Gta6State;
      // A tap still on its way would be lost; its own reload follows.
      if (!pending.current) setState(body);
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

  const send = (change: Change) => {
    setError(null);
    pending.current++;
    queue.current = queue.current.then(async () => {
      try {
        const res = await fetch("/api/gta6", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(change),
        });
        if (!res.ok) throw new Error(String(res.status));
      } catch {
        setError("That change was not saved. Check your connection and try again.");
      }
      if (--pending.current === 0) await reload();
    });
  };

  // / searches, j and k move between lines, Escape closes the open one.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const typing = (e.target as HTMLElement).tagName === "INPUT";
      if (e.key === "Escape") {
        if (typing) (e.target as HTMLElement).blur();
        else setOpen(null);
        return;
      }
      if (typing) return;
      const names = [...document.querySelectorAll<HTMLButtonElement>(".line-open")];
      const at = names.indexOf(document.activeElement as HTMLButtonElement);
      if (e.key === "/") search.current?.focus();
      else if (e.key === "j") names[Math.min(at + 1, names.length - 1)]?.focus();
      else if (e.key === "k") names[Math.max(at - 1, 0)]?.focus();
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const result = completion(state.counters);
  const earned = earnedTrophies(state.counters, state.trophies);
  const proven = earnedTrophies(state.counters);
  const progress = new Map(result.lines.map((l) => [l.id, l]));
  const done = result.lines.filter((l) => l.done).length;

  const words = query.trim().toLowerCase();
  const matches = (...texts: (string | undefined)[]) =>
    !words || texts.some((t) => t?.toLowerCase().includes(words));

  const lines = LINES.filter((l) => {
    const p = progress.get(l.id)!;
    // The open line stays put while you count it, whatever the filter says.
    return (
      l.id === open ||
      (passes(filter, p.done, p.have > 0) && matches(l.name, l.notes?.join(" "), GROUPS[l.group]))
    );
  });
  const left = (l: Line) => l.weight - progress.get(l.id)!.points;
  const row = (line: Line, group?: string) => (
    <LineRow
      key={line.id}
      line={line}
      progress={progress.get(line.id)!}
      group={group}
      open={open === line.id}
      onOpen={() => setOpen(open === line.id ? null : line.id)}
      send={send}
    />
  );

  // A concealed trophy is never a search result: the match alone would give it away.
  const trophies = TROPHIES.filter((t) => {
    const has = earned.has(t.id);
    const started = !!t.counts && (state.counters[t.counts.line] ?? 0) > 0;
    if (!passes(filter, has, started)) return false;
    if (!words) return true;
    return !(t.hidden && !has) && matches(t.name, t.text);
  });
  const unsearched = words ? TROPHIES.filter((t) => t.hidden && !earned.has(t.id)).length : 0;
  const shown = tab === "trophies" ? trophies.length : lines.length;

  return (
    <>
      <ScreenshotReader />
      <Readings
        game="gta6"
        initial={readings}
        socketToken={socketToken}
        describe={describeGta6(state.counters, earned)}
        intro="Read from your screenshots."
      />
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
      <nav className="tabs" aria-label="Lists">
        <Link href="/gta6" aria-current={tab === "checklist" ? "page" : undefined} scroll={false}>
          Checklist{" "}
          <span className="n">
            {done}/{LINES.length}
          </span>
        </Link>
        <Link
          href="/gta6?tab=trophies"
          aria-current={tab === "trophies" ? "page" : undefined}
          scroll={false}
        >
          Trophies{" "}
          <span className="n">
            {earned.size}/{TROPHIES.length}
          </span>
        </Link>
      </nav>

      <div className="finder">
        <input
          ref={search}
          type="search"
          aria-label="Search"
          placeholder={tab === "trophies" ? "Search trophies" : "Search the checklist"}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <div className="choices" role="group" aria-label="Show">
          {(Object.keys(FILTERS) as Filter[]).map((f) => (
            <button key={f} type="button" aria-pressed={filter === f} onClick={() => setFilter(f)}>
              {FILTERS[f]}
            </button>
          ))}
        </div>
        {tab === "checklist" && (
          <label className="by-points">
            <input
              type="checkbox"
              checked={byPoints}
              onChange={(e) => setByPoints(e.target.checked)}
            />
            Most points left first
          </label>
        )}
      </div>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {shown === 0 && <p className="empty">Nothing matches.</p>}

      {tab === "trophies" ? (
        <>
          {GRADES.map((grade) => {
            const list = trophies.filter((t) => t.grade === grade);
            const all = TROPHIES.filter((t) => t.grade === grade);
            if (!list.length) return null;
            return (
              <section key={grade}>
                <div className="section-head">
                  <h2>{GRADE_NAME[grade]}</h2>
                  <span className="mono">
                    {all.filter((t) => earned.has(t.id)).length} / {all.length}
                  </span>
                </div>
                <ul className="lines">
                  {list.map((t) => (
                    <TrophyRow
                      key={t.id}
                      trophy={t}
                      has={earned.has(t.id)}
                      proven={proven.has(t.id)}
                      counted={t.counts ? (state.counters[t.counts.line] ?? 0) : 0}
                      send={send}
                    />
                  ))}
                </ul>
              </section>
            );
          })}
          {unsearched > 0 && (
            <p className="hint">
              Search leaves out the {unsearched} hidden trophies you have not earned.
            </p>
          )}
        </>
      ) : (
        <>
          {byPoints ? (
            <ul className="lines flat">
              {[...lines]
                .sort((a, b) => left(b) - left(a))
                .map((l) => row(l, `${GROUPS[l.group]}.`))}
            </ul>
          ) : (
            (Object.keys(GROUPS) as GroupId[]).map((group) => {
              const list = lines.filter((l) => l.group === group);
              if (!list.length) return null;
              return (
                <section key={group}>
                  <div className="section-head">
                    <h2>{GROUPS[group]}</h2>
                    <span className="mono">
                      {points(result.groups[group].points)} / {result.groups[group].max} points
                    </span>
                  </div>
                  <ul className="lines">{list.map((l) => row(l))}</ul>
                </section>
              );
            })
          )}
          <p className="hint">
            Tap the square to mark a line done, or the line to count it. In game:{" "}
            {CHECKLIST_SCREEN.path}. It opens once the story ends. These lines and weights come from
            guides, and a half-done line is assumed to count in part: where the game disagrees, the
            game is right.
          </p>
          <p className="hint keys">
            Keys: <kbd>/</kbd> search, <kbd>j</kbd> <kbd>k</kbd> line, <kbd>Enter</kbd> open,{" "}
            <kbd>1</kbd> <kbd>5</kbd> <kbd>0</kbd> the three adding buttons, <kbd>-</kbd> take back,{" "}
            <kbd>Esc</kbd> close.
          </p>
        </>
      )}
    </>
  );
}
