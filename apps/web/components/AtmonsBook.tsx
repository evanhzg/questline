"use client";

// The All the Mons quest book: its chapters with your progress, then one chapter's quests, each after
// the quests it waits on. Tap the square to mark a quest done; the game stays the judge, so a quest
// can be marked before what it waits on.
import type { RouteView } from "@/lib/atmons-route";
import { AtmonsRoute } from "./AtmonsRoute";
import { TranslationProgress } from "./TranslationProgress";
import type { TranslationStatus } from "@/lib/atmons-text";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import type { ChapterContent, QuestReward, QuestTask } from "@questline/minecraft";
import type { AtmonsBook, AtmonsChapter, AtmonsQuest } from "@/lib/atmons";
import { openSocket } from "@/lib/socket";
import { Mark } from "./Mark";

const FILTERS = { all: "All", todo: "Not done", done: "Done" };
type Filter = keyof typeof FILTERS;

function Meter({ n, of }: { n: number; of: number }) {
  return (
    <span className="meter" aria-hidden="true">
      <b style={{ width: `${of ? Math.min(100, (n / of) * 100) : 0}%` }} />
    </span>
  );
}

/** Done and required (not optional) quests of a chapter. */
function chapterTally(c: ChapterContent, done: Set<string>) {
  const optional = new Set(c.optional);
  const required = c.quests.filter((q) => !optional.has(q));
  return {
    required: required.length,
    done: required.filter((q) => done.has(q)).length,
    optional: c.optional.length,
    optionalDone: c.optional.filter((q) => done.has(q)).length,
  };
}

const taskText = (t: QuestTask) => `${t.title}${t.optional ? " (optional)" : ""}`;

function rewardText(r: QuestReward): string {
  if (r.title) return r.title;
  if (r.type === "item" && r.item) {
    const name = r.item.split(":").pop()!.replace(/_/g, " ");
    return `${r.count && r.count > 1 ? `${r.count}× ` : ""}${name}`;
  }
  if (r.type === "xp") return `${r.xp ?? 0} XP`;
  if (r.type === "xp_levels") return `${r.levels ?? 0} levels`;
  if (r.tableTitle) return `${r.tableTitle} (${r.type})`;
  return r.type.replace(/_/g, " ");
}

/** Whether what the quest waits on is done, by its rule. */
function ready(q: AtmonsQuest, done: Set<string>): boolean {
  const deps = q.dependencies;
  if (!deps.length) return true;
  const have = deps.filter((d) => done.has(d)).length;
  if (q.requirement.startsWith("one_")) return have >= 1;
  if (q.minRequired && q.minRequired < deps.length) return have >= q.minRequired;
  return have === deps.length;
}

function QuestBody({
  quest,
  names,
  done,
}: {
  quest: AtmonsQuest;
  names: (id: string) => string;
  done: Set<string>;
}) {
  const rule =
    quest.requirement.startsWith("one_") || (quest.minRequired ?? 0) > 0
      ? `${quest.requirement.startsWith("one_") ? 1 : quest.minRequired} of`
      : "";
  return (
    <span className="line-main">
      <b>
        {quest.title}
        {quest.optional && <span className="tag">Optional</span>}
        {quest.repeatable && <span className="tag">Repeatable</span>}
      </b>
      {quest.subtitle && <small>{quest.subtitle}</small>}
      <small>
        {quest.sequentialTasks ? "In order: " : "Tasks: "}
        {quest.tasks.map(taskText).join(" · ") || "none"}
      </small>
      {quest.dependencies.length > 0 && (
        <small>
          After {rule}{" "}
          {quest.dependencies.map((d) => `${done.has(d) ? "✓ " : ""}${names(d)}`).join(", ")}
        </small>
      )}
      {quest.rewards.length > 0 && (
        <small>Rewards: {quest.rewards.map(rewardText).join(" · ")}</small>
      )}
      {quest.description.length > 0 && (
        <details className="quest-text">
          <summary>
            <small>Read the quest</small>
          </summary>
          {quest.description
            .join("\n")
            .split(/\n{2,}/)
            .map((p, i) => (
              <p key={i}>{p}</p>
            ))}
        </details>
      )}
    </span>
  );
}

function QuestRow({
  quest,
  done,
  names,
  send,
}: {
  quest: AtmonsQuest;
  done: Set<string>;
  names: (id: string) => string;
  send: (quest: string, done: boolean) => void;
}) {
  const has = done.has(quest.id);
  const open = ready(quest, done);
  const waiting = quest.dependencies.filter((d) => !done.has(d)).length;
  // Hidden in game until done, or until what it waits on is: a placeholder stands in until tapped.
  const concealed =
    !has && (quest.hidden === "invisible" || (quest.hidden === "until-deps-complete" && !open));
  const name = concealed ? "Hidden quest" : quest.title;
  return (
    <li className={has ? "done" : undefined} id={`q-${quest.id}`}>
      <button
        type="button"
        className="tick"
        aria-pressed={has}
        aria-label={`${name}: mark ${has ? "not done" : "done"}`}
        title={
          has
            ? "Tap to undo"
            : open
              ? "Tap to mark done"
              : "Waiting on other quests; tap to mark done anyway"
        }
        onClick={() => send(quest.id, !has)}
      >
        <Mark kind={has ? "done" : open ? "todo" : "locked"} />
      </button>
      {concealed ? (
        <details className="spoiler">
          <summary>
            <b>Hidden quest</b>
            <small>Hidden in game for now. Tap to reveal.</small>
          </summary>
          <QuestBody quest={quest} names={names} done={done} />
        </details>
      ) : (
        <QuestBody quest={quest} names={names} done={done} />
      )}
      <span className="line-figures">
        <span className="mono">{has ? "Done" : open ? "Ready" : `Waits on ${waiting}`}</span>
      </span>
    </li>
  );
}

export function AtmonsBookView({
  book,
  route,
  translation,
  chapter,
  missing,
  initialDone,
  socketToken,
  packKey = "atmons",
  baseHref = "/atmons",
}: {
  book: AtmonsBook;
  /** The chapter open, or null for the list of chapters. */
  chapter: AtmonsChapter | null;
  /** Where to go next, for the list of chapters. */
  route: RouteView | null;
  /** How far the French translation is, for the list of chapters. */
  translation: TranslationStatus | null;
  /** A chapter was asked for that this pack does not have. */
  missing: boolean;
  initialDone: string[];
  socketToken: string;
  /** Pack key for multi-pack API routes (5.17). */
  packKey?: string;
  /** Base route for chapter links (5.17), e.g. `/atmons` or `/mc/vanilla`. */
  baseHref?: string;
}) {
  const qs = packKey !== "atmons" ? `?pack=${encodeURIComponent(packKey)}` : "";
  const [done, setDone] = useState(() => new Set(initialDone));
  const [filter, setFilter] = useState<Filter>("all");
  const [error, setError] = useState<string | null>(null);
  // Taps are sent one after another, so the server sees them in the order they were made.
  const queue = useRef(Promise.resolve());
  const pending = useRef(0);

  const reload = useCallback(async () => {
    try {
      const res = await fetch(`/api/atmons${qs}`, { cache: "no-store" });
      if (!res.ok) throw new Error(String(res.status));
      const body = (await res.json()) as { done: string[] };
      if (!pending.current) setDone(new Set(body.done));
    } catch {
      setError("Could not refresh your progress. Check your connection.");
    }
  }, [qs]);

  useEffect(() => {
    const { socket, release } = openSocket(socketToken);
    const onChange = () => void reload();
    socket.on("progress.changed", onChange);
    return () => {
      socket.off("progress.changed", onChange);
      release();
    };
  }, [socketToken, reload]);

  const send = (quest: string, mark: boolean) => {
    setError(null);
    setDone((d) => {
      const next = new Set(d);
      if (mark) next.add(quest);
      else next.delete(quest);
      return next;
    });
    pending.current++;
    queue.current = queue.current.then(async () => {
      try {
        const res = await fetch(`/api/atmons${qs}`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ quest, done: mark }),
        });
        if (!res.ok) throw new Error(String(res.status));
      } catch {
        setError("That change was not saved. Check your connection and try again.");
      }
      if (--pending.current === 0) await reload();
    });
  };

  const total = book.chapters.reduce(
    (t, c) => {
      const x = chapterTally(c, done);
      return {
        required: t.required + x.required,
        done: t.done + x.done,
        optionalDone: t.optionalDone + x.optionalDone,
        complete: t.complete + (x.required > 0 && x.done === x.required ? 1 : 0),
      };
    },
    { required: 0, done: 0, optionalDone: 0, complete: 0 },
  );
  const errorLine = error && (
    <p className="error" role="alert">
      {error}
    </p>
  );

  if (chapter) {
    const c = chapter.chapter;
    const t = chapterTally(c, done);
    const inChapter = new Map(chapter.quests.map((q) => [q.id, q.title]));
    const chapterName = (id: string) =>
      book.chapters.find((x) => x.id === id)?.title ?? "another chapter";
    const names = (id: string) => {
      const here = inChapter.get(id);
      if (here) return here;
      const o = chapter.outside[id];
      return o ? `${o.title} (${chapterName(o.chapter)})` : "a quest";
    };
    const shown = chapter.quests.filter(
      (q) => filter === "all" || (filter === "done") === done.has(q.id),
    );
    const linked = c.links.length;
    return (
      <>
        <p>
          <Link href={baseHref}>← All chapters</Link>
        </p>
        <div className="section-head">
          <h2>{c.title}</h2>
          <span className="mono">
            {t.done} / {t.required}
            {t.optional > 0 && ` · ${t.optionalDone} / ${t.optional} optional`}
          </span>
        </div>
        {c.subtitle && <p className="hint">{c.subtitle}</p>}
        <div className="finder">
          <div className="choices" role="group" aria-label="Show">
            {(Object.keys(FILTERS) as Filter[]).map((f) => (
              <button
                key={f}
                type="button"
                aria-pressed={filter === f}
                onClick={() => setFilter(f)}
              >
                {FILTERS[f]}
              </button>
            ))}
          </div>
        </div>
        {errorLine}
        {shown.length === 0 && <p className="empty">Nothing here.</p>}
        <ul className="lines quests">
          {shown.map((q) => (
            <QuestRow key={q.id} quest={q} done={done} names={names} send={send} />
          ))}
        </ul>
        <p className="hint">
          Each quest comes after the ones it waits on. Tap the square to mark a quest done; a small
          square means it still waits on others. Optional quests do not count toward the chapter.
          {linked > 0 && ` ${linked} quests of other chapters also show in this chapter in game.`}
        </p>
      </>
    );
  }

  const groups = [{ id: "", title: "General" }, ...book.groups].filter((g) =>
    book.chapters.some((c) => c.group === g.id),
  );
  return (
    <>
      <dl className="stats">
        <div className="stat">
          <dt>Quests done</dt>
          <dd className="green">
            {total.done} / {total.required}
          </dd>
        </div>
        <div className="stat">
          <dt>Chapters complete</dt>
          <dd>
            {total.complete} / {book.chapters.length}
          </dd>
        </div>
        <div className="stat">
          <dt>Optional done</dt>
          <dd>{total.optionalDone}</dd>
        </div>
        <div className="stat">
          <dt>Pack</dt>
          <dd className="mono">{book.pack.version}</dd>
        </div>
      </dl>
      {missing && (
        <p className="error" role="alert">
          That chapter is not in this version of the pack.
        </p>
      )}
      {errorLine}
      {book.pack.diff && (
        <p className="hint">
          Updated from {book.pack.diff.from}: {book.pack.diff.added} quests added,{" "}
          {book.pack.diff.removed.length} removed, {book.pack.diff.changed.length} changed. Your
          progress came along by quest.
        </p>
      )}
      {translation && <TranslationProgress initial={translation} packKey={packKey} />}
      {route && (
        <AtmonsRoute
          initial={route}
          chapters={book.chapters}
          socketToken={socketToken}
          packKey={packKey}
          baseHref={baseHref}
        />
      )}
      {groups.map((g) => (
        <section key={g.id || "general"}>
          <div className="section-head">
            <h2>{g.title}</h2>
          </div>
          <ul className="lines">
            {book.chapters
              .filter((c) => c.group === g.id)
              .map((c) => {
                const t = chapterTally(c, done);
                const complete = t.required > 0 && t.done === t.required;
                return (
                  <li key={c.id} className={complete ? "done" : undefined}>
                    <span className="tick" aria-hidden="true">
                      <Mark
                        kind={complete ? "done" : t.done + t.optionalDone > 0 ? "doing" : "todo"}
                      />
                    </span>
                    <Link className="line-open" href={`${baseHref}?chapter=${c.id}`}>
                      <span className="line-main">
                        <b>{c.title}</b>
                        <small>
                          {[c.subtitle, t.optional ? `${t.optional} optional` : ""]
                            .filter(Boolean)
                            .join(" · ")}
                        </small>
                      </span>
                      <span className="line-figures">
                        <span className="mono">
                          {t.done} / {t.required}
                        </span>
                        <Meter n={t.done} of={t.required} />
                      </span>
                    </Link>
                  </li>
                );
              })}
          </ul>
        </section>
      ))}
      <p className="hint">
        The chapters and quests come from the pack&apos;s own quest book, version{" "}
        {book.pack.version}. Mark quests by hand for now; reading your save comes next.
      </p>
    </>
  );
}
