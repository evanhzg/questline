"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Mark, type MarkKind } from "./Mark";
import { PageHead } from "./PageHead";
import { useFormat } from "./Prefs";
import type { AppliedLine } from "@questline/planner/autonomy";
import { AiChanges } from "./AiChanges";
import { Icon } from "./Icon";
import { Proposals, type ProposalView } from "./Proposals";
import { openSocket } from "@/lib/socket";

type Status = "TODO" | "DOING" | "DONE" | "SKIPPED" | "BLOCKED";
interface Task {
  id: string;
  title: string;
  detail: string | null;
  status: Status;
  gameKey: string | null;
  project: string | null;
  estimateMin: number | null;
  priority: number;
  dueAt: string | null;
  /** Locked (7.1): the AI's changes to it always wait for review. */
  locked?: boolean;
  /** A subtask's parent (7.1). */
  parentId?: string | null;
  /** Planner pins (3.4.1): weekdays (0 Monday; empty: any) and hours, in minutes of the day. */
  planWeekdays?: number[];
  planFromMin?: number | null;
  planToMin?: number | null;
  updatedAt: string;
  /** The AI's latest comment, if it left one. */
  comments?: { body: string }[];
}
interface Comment {
  id: string;
  author: string;
  body: string;
  createdAt: string;
}
interface Revision {
  id: string;
  actor: string;
  reason: string | null;
  before: unknown;
  after: unknown;
  createdAt: string;
}

const STATUSES: Status[] = ["TODO", "DOING", "DONE", "SKIPPED", "BLOCKED"];
const STATUS_LABEL: Record<Status, string> = {
  TODO: "To do",
  DOING: "Doing",
  DONE: "Done",
  SKIPPED: "Skipped",
  BLOCKED: "Blocked",
};
/** Clicking the marker moves a task along the route: to do, doing, done, and around again. */
const NEXT: Record<Status, Status> = {
  TODO: "DOING",
  DOING: "DONE",
  DONE: "TODO",
  SKIPPED: "TODO",
  BLOCKED: "DOING",
};
const MARK: Record<Status, MarkKind> = {
  TODO: "todo",
  DOING: "doing",
  DONE: "done",
  SKIPPED: "dashed",
  BLOCKED: "blocked",
};
const TAG: Record<Status, [label: string, tone: string]> = {
  TODO: ["Queued", ""],
  DOING: ["Active", "on"],
  DONE: ["Done", ""],
  SKIPPED: ["Skipped", ""],
  BLOCKED: ["Blocked", "warn"],
};
/** Open work first, finished work last. */
const RANK: Record<Status, number> = { DOING: 0, TODO: 1, BLOCKED: 2, DONE: 3, SKIPPED: 4 };

const FIELD_LABEL: Record<string, string> = {
  title: "Title",
  detail: "Notes",
  status: "Status",
  gameKey: "Game",
  project: "Project",
  estimateMin: "Estimate",
  priority: "Priority",
  dueAt: "Due",
  planWeekdays: "Planned on",
  planFromMin: "Planned from",
  planToMin: "Planned until",
};
const WHO: Record<string, string> = {
  USER: "you",
  AI: "the AI",
  RULE: "a rule",
  SYSTEM: "the system",
};

const fmt = (min: number) =>
  min >= 60 ? `${Math.floor(min / 60)} h${min % 60 ? ` ${min % 60}` : ""}` : `${min} min`;

const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const hhmm = (m: number) =>
  `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;

function show(key: string, value: unknown): string {
  if (key === "planWeekdays" && Array.isArray(value))
    return value.length ? value.map((d) => DAYS[d as number]).join(", ") : "any day";
  if ((key === "planFromMin" || key === "planToMin") && typeof value === "number")
    return hhmm(value);
  if (value === null || value === undefined || value === "") return "empty";
  if (key === "status") return STATUS_LABEL[value as Status] ?? String(value);
  if (key === "dueAt") return String(value).slice(0, 10);
  if (key === "estimateMin") return fmt(Number(value));
  return String(value);
}

function describe(h: Revision): string {
  if (h.reason === "created") return "Created";
  if (h.reason === "deleted") return "Deleted";
  const before = (h.before ?? {}) as Record<string, unknown>;
  const after = (h.after ?? {}) as Record<string, unknown>;
  return Object.keys(after)
    .map((k) => `${FIELD_LABEL[k] ?? k}: ${show(k, before[k])} to ${show(k, after[k])}`)
    .join("; ");
}

async function call<T>(url: string, method = "GET", body?: unknown): Promise<T> {
  const res = await fetch(url, {
    method,
    headers: body ? { "content-type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) throw new Error(`${method} ${url}: ${res.status}`);
  return res.status === 204 ? (undefined as T) : ((await res.json()) as T);
}

/** The check box: a click moves the task on. */
function Waypoint({
  status,
  title,
  onClick,
}: {
  status: Status;
  title: string;
  onClick: () => void;
}) {
  const next = STATUS_LABEL[NEXT[status]].toLowerCase();
  return (
    <button
      className="waypoint"
      onClick={onClick}
      aria-label={`${title}: ${STATUS_LABEL[status].toLowerCase()}. Mark as ${next}`}
      title={`${STATUS_LABEL[status]}. Click to mark as ${next}`}
    >
      <Mark kind={MARK[status]} />
    </button>
  );
}

/** Text or number cell: saves on Enter or when focus leaves, only if the value changed. */
function Cell({
  value,
  onSave,
  type = "text",
  placeholder,
  label,
}: {
  value: string | number | null;
  onSave: (v: string) => void;
  type?: "text" | "number" | "date";
  placeholder?: string;
  label: string;
}) {
  const initial = value === null ? "" : String(value);
  const [draft, setDraft] = useState(initial);
  const [focused, setFocused] = useState(false);
  useEffect(() => setDraft(initial), [initial]);
  const commit = () => draft !== initial && onSave(draft);
  // An empty date shows as quiet text until it is focused, instead of a row of "mm/dd/yyyy".
  const shownType = type === "date" && !draft && !focused ? "text" : type;
  return (
    <input
      type={shownType}
      onFocus={() => setFocused(true)}
      aria-label={label}
      value={draft}
      placeholder={placeholder}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => {
        setFocused(false);
        commit();
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter") e.currentTarget.blur();
        if (e.key === "Escape") setDraft(initial);
      }}
    />
  );
}

/** Keeps a task to some days and hours in the planner (3.4.1). */
function Pins({
  task,
  onPatch,
}: {
  task: Task;
  onPatch: (fields: Record<string, unknown>) => void;
}) {
  const days = task.planWeekdays ?? [];
  const from = task.planFromMin ?? null;
  const to = task.planToMin ?? null;
  const toggle = (d: number) =>
    onPatch({
      planWeekdays: days.includes(d) ? days.filter((x) => x !== d) : [...days, d].sort(),
    });
  const half = Array.from({ length: 49 }, (_, i) => i * 30);
  return (
    <section className="pins">
      <h3>When to plan it</h3>
      <div className="choices" role="group" aria-label="Days the planner may use">
        {DAYS.map((d, i) => (
          <button key={d} type="button" aria-pressed={days.includes(i)} onClick={() => toggle(i)}>
            {d}
          </button>
        ))}
        <button
          type="button"
          aria-pressed={days.length === 0}
          onClick={() => onPatch({ planWeekdays: [] })}
        >
          Any day
        </button>
      </div>
      <div className="choices">
        <label>
          From{" "}
          <select
            value={from ?? ""}
            onChange={(e) =>
              onPatch({ planFromMin: e.target.value === "" ? null : Number(e.target.value) })
            }
          >
            <option value="">any time</option>
            {half.slice(0, 48).map((m) => (
              <option key={m} value={m} disabled={to !== null && m >= to}>
                {hhmm(m)}
              </option>
            ))}
          </select>
        </label>
        <label>
          until{" "}
          <select
            value={to ?? ""}
            onChange={(e) =>
              onPatch({ planToMin: e.target.value === "" ? null : Number(e.target.value) })
            }
          >
            <option value="">any time</option>
            {half.slice(1).map((m) => (
              <option key={m} value={m} disabled={from !== null && m <= from}>
                {hhmm(m)}
              </option>
            ))}
          </select>
        </label>
      </div>
      <p className="meta">Inside your play hours on /planner. Empty: any day, any time.</p>
    </section>
  );
}

function Detail({
  task,
  tick,
  onPatch,
  onDelete,
  onClose,
}: {
  task: Task;
  tick: number;
  onPatch: (fields: Record<string, unknown>) => void;
  onDelete: () => void;
  onClose: () => void;
}) {
  const { stamp } = useFormat();
  const [comments, setComments] = useState<Comment[]>([]);
  const [history, setHistory] = useState<Revision[]>([]);
  const [text, setText] = useState("");
  const [notes, setNotes] = useState(task.detail ?? "");
  useEffect(() => setNotes(task.detail ?? ""), [task.detail]);

  useEffect(() => {
    void call<Comment[]>(`/api/tasks/${task.id}/comments`).then(setComments);
    void call<Revision[]>(`/api/tasks/${task.id}/history`).then(setHistory);
  }, [task.id, tick]);

  const send = async () => {
    if (!text.trim()) return;
    await call(`/api/tasks/${task.id}/comments`, "POST", { body: text });
    setText("");
  };

  return (
    <aside className="drawer" aria-label="Quest details">
      <div className="drawer-head">
        <h2>{task.title}</h2>
        <button className="quiet" onClick={onClose} aria-label="Close details">
          Close
        </button>
      </div>
      <div className="drawer-body">
        <label>
          Status
          <select value={task.status} onChange={(e) => onPatch({ status: e.target.value })}>
            {STATUSES.map((s) => (
              <option key={s} value={s}>
                {STATUS_LABEL[s]}
              </option>
            ))}
          </select>
        </label>
        <label>
          Notes
          <textarea
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            onBlur={() =>
              notes !== (task.detail ?? "") && onPatch({ detail: notes.trim() || null })
            }
          />
        </label>
        <Pins task={task} onPatch={onPatch} />
        <section>
          <h3>Comments</h3>
          <ul>
            {comments.map((c) => (
              <li key={c.id}>
                {c.body}
                <span className="meta">
                  From {WHO[c.author] ?? c.author}, {stamp(c.createdAt)}
                </span>
              </li>
            ))}
            {comments.length === 0 && <li className="meta">No comments yet.</li>}
          </ul>
          <div className="add-bar">
            <input
              type="text"
              aria-label="New comment"
              value={text}
              placeholder="Write a comment"
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && void send()}
            />
            <button className="btn ghost" onClick={() => void send()}>
              Post comment
            </button>
          </div>
        </section>
        <section>
          <h3>History</h3>
          <ul>
            {history.map((h) => (
              <li key={h.id}>
                {describe(h)}
                <span className="meta">
                  By {WHO[h.actor] ?? h.actor}, {stamp(h.createdAt)}
                </span>
              </li>
            ))}
          </ul>
        </section>
        <p>
          <button
            className="quiet danger"
            onClick={() =>
              window.confirm("Delete this quest? Its comments go with it.") && onDelete()
            }
          >
            Delete quest
          </button>
        </p>
      </div>
    </aside>
  );
}

export function TodoTable({
  initial,
  proposals,
  applied,
  socketToken,
}: {
  initial: Task[];
  proposals: ProposalView[];
  applied: AppliedLine[];
  socketToken: string;
}) {
  const [tasks, setTasks] = useState<Task[]>(initial);
  const [filter, setFilter] = useState<Status | "">("");
  const [open, setOpen] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const [title, setTitle] = useState("");
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(
    () =>
      call<Task[]>("/api/tasks")
        .then(setTasks)
        .catch(() => setError("Could not refresh the list. Check your connection.")),
    [],
  );

  // Any change from any screen, a device or the AI arrives as a signal; refetch through the API.
  useEffect(() => {
    const { socket, release } = openSocket(socketToken);
    const onChange = () => {
      void reload();
      setTick((t) => t + 1);
    };
    socket.on("task.changed", onChange);
    return () => {
      socket.off("task.changed", onChange);
      release();
    };
  }, [socketToken, reload]);

  const patch = async (id: string, fields: Record<string, unknown>) => {
    setError(null);
    try {
      await call(`/api/tasks/${id}`, "PATCH", fields);
    } catch {
      setError("That change was not saved. Try again.");
    }
    await reload();
    setTick((t) => t + 1);
  };

  const add = async () => {
    if (!title.trim()) return;
    await call("/api/tasks", "POST", { title });
    setTitle("");
    await reload();
  };

  const remove = async (id: string) => {
    await call(`/api/tasks/${id}`, "DELETE");
    if (open === id) setOpen(null);
    await reload();
  };

  const ordered = [...tasks].sort((a, b) => RANK[a.status] - RANK[b.status]);
  const shown = filter ? ordered.filter((t) => t.status === filter) : ordered;
  const count = (s: Status) => tasks.filter((t) => t.status === s).length;
  const minutesLeft = tasks
    .filter((t) => t.status === "TODO" || t.status === "DOING" || t.status === "BLOCKED")
    .reduce((sum, t) => sum + (t.estimateMin ?? 0), 0);

  const newRef = useRef<HTMLInputElement>(null);
  const openTask = tasks.find((t) => t.id === open) ?? null;

  // n focuses the new-task field, Esc closes the details, arrows move between task titles.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      const typing = ["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName);
      if (e.key === "n" && !typing && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        newRef.current?.focus();
      }
      if (e.key === "Escape" && !typing) setOpen(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const openCount = count("TODO") + count("DOING") + count("BLOCKED");

  const moveFocus = (e: React.KeyboardEvent) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    const el = e.target as HTMLInputElement;
    if (el.getAttribute("aria-label") !== "Quest") return;
    const all = Array.from(document.querySelectorAll<HTMLInputElement>(".quest-title input"));
    const next = all[all.indexOf(el) + (e.key === "ArrowDown" ? 1 : -1)];
    if (next) {
      e.preventDefault();
      next.focus();
    }
  };

  const chips: { key: Status | ""; label: string; n: number }[] = [
    { key: "", label: "All", n: tasks.length },
    ...STATUSES.map((s) => ({ key: s as Status | "", label: STATUS_LABEL[s], n: count(s) })),
  ];

  return (
    <>
      <PageHead
        kicker={`${openCount} open · ${count("DONE")} done${minutesLeft ? ` · ${fmt(minutesLeft)} left` : ""}`}
        title="Quests &"
        accent="proposals"
      >
        <button className="btn" onClick={() => newRef.current?.focus()}>
          + New quest
        </button>
      </PageHead>
      <div className="tabs" role="group" aria-label="Filter by status">
        {chips.map((c) => (
          <button key={c.label} aria-pressed={filter === c.key} onClick={() => setFilter(c.key)}>
            {c.label} <span className="n">{c.n}</span>
          </button>
        ))}
      </div>
      <Proposals initial={proposals} socketToken={socketToken} onAdded={() => void reload()} />
      <AiChanges initial={applied} socketToken={socketToken} onChanged={() => void reload()} />
      <div className="add-bar">
        <input
          ref={newRef}
          type="text"
          aria-label="New quest"
          value={title}
          placeholder="What is the next quest?"
          onChange={(e) => setTitle(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && void add()}
        />
        <button className="btn ghost" onClick={() => void add()}>
          Add quest
        </button>
      </div>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <div className="section-head">
        <h2>
          Your <em>list</em>
        </h2>
        <span className="mono">
          {shown.length} {shown.length === 1 ? "item" : "items"}
        </span>
      </div>
      <ul className="quests" onKeyDown={moveFocus}>
        {shown.map((t) => {
          const [tag, tone] = TAG[t.status];
          const note = t.comments?.[0]?.body;
          const parent = t.parentId ? tasks.find((p) => p.id === t.parentId) : undefined;
          return (
            <li
              key={t.id}
              className={`quest ${t.status.toLowerCase()}${open === t.id ? " open" : ""}`}
            >
              <Waypoint
                status={t.status}
                title={t.title}
                onClick={() => void patch(t.id, { status: NEXT[t.status] })}
              />
              <div style={{ minWidth: 0 }}>
                {parent && <p className="quest-parent">↳ {parent.title}</p>}
                <div className="quest-title">
                  <Cell
                    label="Quest"
                    value={t.title}
                    onSave={(v) => void patch(t.id, { title: v })}
                  />
                </div>
                <div className="quest-meta">
                  <label>
                    Game
                    <Cell
                      label="Game"
                      value={t.gameKey}
                      placeholder="none"
                      onSave={(v) => void patch(t.id, { gameKey: v.trim() || null })}
                    />
                  </label>
                  <label>
                    Project
                    <Cell
                      label="Project"
                      value={t.project}
                      placeholder="none"
                      onSave={(v) => void patch(t.id, { project: v.trim() || null })}
                    />
                  </label>
                  <label>
                    Min
                    <Cell
                      label="Estimate in minutes"
                      type="number"
                      value={t.estimateMin}
                      placeholder="–"
                      onSave={(v) => void patch(t.id, { estimateMin: v === "" ? null : Number(v) })}
                    />
                  </label>
                  <label>
                    Priority
                    <Cell
                      label="Priority"
                      type="number"
                      value={t.priority}
                      onSave={(v) => void patch(t.id, { priority: Number(v) || 0 })}
                    />
                  </label>
                  <label>
                    Due
                    <Cell
                      label="Due date"
                      type="date"
                      placeholder="no date"
                      value={t.dueAt ? t.dueAt.slice(0, 10) : null}
                      onSave={(v) => void patch(t.id, { dueAt: v ? `${v}T00:00:00.000Z` : null })}
                    />
                  </label>
                </div>
                {note && (
                  <p className="quest-note">
                    <b>AI COMMENT</b>
                    <span>{note}</span>
                  </p>
                )}
              </div>
              <div className="quest-side">
                <span className={`tag ${tone}`}>{tag}</span>
                <button
                  className={`quiet lock${t.locked ? " on" : ""}`}
                  aria-pressed={Boolean(t.locked)}
                  aria-label={t.locked ? `Unlock ${t.title}` : `Lock ${t.title}`}
                  title={
                    t.locked
                      ? "Locked: the AI's changes wait for you"
                      : "Lock: the AI's changes will always wait for you"
                  }
                  onClick={() => void patch(t.id, { locked: !t.locked })}
                >
                  <Icon name={t.locked ? "lock" : "unlock"} />
                </button>
                <button
                  className="quiet"
                  aria-expanded={open === t.id}
                  onClick={() => setOpen(open === t.id ? null : t.id)}
                >
                  Details
                </button>
              </div>
            </li>
          );
        })}
      </ul>
      {shown.length === 0 && (
        <p className="empty">
          {filter ? "No quests with this status." : "Add your first quest above."}
        </p>
      )}
      {openTask && (
        <>
          <div className="scrim" onClick={() => setOpen(null)} />
          <Detail
            task={openTask}
            tick={tick}
            onPatch={(f) => void patch(openTask.id, f)}
            onDelete={() => void remove(openTask.id)}
            onClose={() => setOpen(null)}
          />
        </>
      )}
      <p className="hint">
        <kbd>n</kbd> new quest, <kbd>↑</kbd> <kbd>↓</kbd> move between titles, <kbd>Esc</kbd> close
        details.
      </p>
    </>
  );
}
