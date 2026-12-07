"use client";

import { useCallback, useEffect, useRef, useState } from "react";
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
  updatedAt: string;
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
};
const WHO: Record<string, string> = {
  USER: "you",
  AI: "the AI",
  RULE: "a rule",
  SYSTEM: "the system",
};

const fmt = (min: number) =>
  min >= 60 ? `${Math.floor(min / 60)} h${min % 60 ? ` ${min % 60}` : ""}` : `${min} min`;
const when = (iso: string) =>
  new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });

function show(key: string, value: unknown): string {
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

/** The marker on the route. Each state has its own shape, so status reads without colour. */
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
      <svg viewBox="0 0 20 20" aria-hidden="true" fill="none">
        {status === "TODO" && (
          <circle
            cx="10"
            cy="10"
            r="7"
            style={{ fill: "var(--surface)", stroke: "var(--ink)" }}
            strokeWidth="1.6"
          />
        )}
        {status === "DOING" && (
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
        {status === "DONE" && (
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
        {status === "SKIPPED" && (
          <circle
            cx="10"
            cy="10"
            r="7"
            style={{ stroke: "var(--faint)" }}
            strokeWidth="1.6"
            strokeDasharray="2.6 2.6"
          />
        )}
        {status === "BLOCKED" && (
          <>
            <circle
              cx="10"
              cy="10"
              r="7"
              style={{ fill: "var(--surface)", stroke: "var(--red)" }}
              strokeWidth="1.6"
            />
            <path
              d="M6.5 13.5 L13.5 6.5"
              style={{ stroke: "var(--red)" }}
              strokeWidth="1.8"
              strokeLinecap="round"
            />
          </>
        )}
      </svg>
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
    <aside className="drawer" aria-label="Task details">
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
        <section>
          <h3>Comments</h3>
          <ul>
            {comments.map((c) => (
              <li key={c.id}>
                {c.body}
                <span className="meta">
                  From {WHO[c.author] ?? c.author}, {when(c.createdAt)}
                </span>
              </li>
            ))}
            {comments.length === 0 && <li className="meta">No comments yet.</li>}
          </ul>
          <div className="bar">
            <input
              type="text"
              aria-label="New comment"
              value={text}
              placeholder="Write a comment"
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && void send()}
            />
            <button onClick={() => void send()}>Post comment</button>
          </div>
        </section>
        <section>
          <h3>History</h3>
          <ul>
            {history.map((h) => (
              <li key={h.id}>
                {describe(h)}
                <span className="meta">
                  By {WHO[h.actor] ?? h.actor}, {when(h.createdAt)}
                </span>
              </li>
            ))}
          </ul>
        </section>
        <p>
          <button
            className="quiet danger"
            onClick={() =>
              window.confirm("Delete this task? Its comments go with it.") && onDelete()
            }
          >
            Delete task
          </button>
        </p>
      </div>
    </aside>
  );
}

export function TodoTable({
  initial,
  proposals,
  socketToken,
}: {
  initial: Task[];
  proposals: ProposalView[];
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

  const moveFocus = (e: React.KeyboardEvent) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    const el = e.target as HTMLInputElement;
    if (el.getAttribute("aria-label") !== "Task") return;
    const all = Array.from(document.querySelectorAll<HTMLInputElement>("td.title input"));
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
      <h1>Tasks</h1>
      <p className="summary">
        {tasks.length === 0
          ? "Nothing planned yet."
          : `${count("TODO")} to do, ${count("DOING")} doing, ${count("DONE")} done.${minutesLeft ? ` About ${fmt(minutesLeft)} of work left.` : ""}`}
      </p>
      <Proposals initial={proposals} socketToken={socketToken} onAdded={() => void reload()} />
      <div className="bar">
        <input
          ref={newRef}
          type="text"
          aria-label="New task"
          value={title}
          placeholder="What is the next task?"
          onChange={(e) => setTitle(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && void add()}
        />
        <button className="btn" onClick={() => void add()}>
          Add task
        </button>
      </div>
      <div className="filters" role="group" aria-label="Filter by status">
        {chips.map((c) => (
          <button
            key={c.label}
            className="chip"
            aria-pressed={filter === c.key}
            onClick={() => setFilter(c.key)}
          >
            {c.label} <span className="n">{c.n}</span>
          </button>
        ))}
      </div>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <div className={`workspace${openTask ? " with-drawer" : ""}`}>
        <div className="list">
          <table onKeyDown={moveFocus}>
            <thead>
              <tr>
                <th className="c-stop">
                  <span style={{ position: "absolute", left: -9999 }}>Status</span>
                </th>
                <th>Task</th>
                <th className="c-game">Game</th>
                <th className="c-project">Project</th>
                <th className="c-est">Estimate</th>
                <th className="c-prio">Priority</th>
                <th className="c-due">Due</th>
                <th className="c-act" />
              </tr>
            </thead>
            <tbody>
              {shown.map((t, i) => {
                const classes = [
                  "row",
                  t.status.toLowerCase(),
                  open === t.id ? "open" : "",
                  i === 0 ? "first" : "",
                  i === shown.length - 1 ? "last" : "",
                  shown[i - 1]?.status === "DONE" ? "from-done" : "",
                ].join(" ");
                return (
                  <tr key={t.id} className={classes}>
                    <td className="stop">
                      <Waypoint
                        status={t.status}
                        title={t.title}
                        onClick={() => void patch(t.id, { status: NEXT[t.status] })}
                      />
                    </td>
                    <td className="title">
                      <Cell
                        label="Task"
                        value={t.title}
                        onSave={(v) => void patch(t.id, { title: v })}
                      />
                    </td>
                    <td className="game" data-label="Game">
                      <Cell
                        label="Game"
                        value={t.gameKey}
                        placeholder="none"
                        onSave={(v) => void patch(t.id, { gameKey: v.trim() || null })}
                      />
                    </td>
                    <td className="project" data-label="Project">
                      <Cell
                        label="Project"
                        value={t.project}
                        placeholder="none"
                        onSave={(v) => void patch(t.id, { project: v.trim() || null })}
                      />
                    </td>
                    <td className="est num" data-label="Estimate (min)">
                      <Cell
                        label="Estimate in minutes"
                        type="number"
                        value={t.estimateMin}
                        placeholder="min"
                        onSave={(v) =>
                          void patch(t.id, { estimateMin: v === "" ? null : Number(v) })
                        }
                      />
                    </td>
                    <td className="prio num" data-label="Priority">
                      <Cell
                        label="Priority"
                        type="number"
                        value={t.priority}
                        onSave={(v) => void patch(t.id, { priority: Number(v) || 0 })}
                      />
                    </td>
                    <td className="due" data-label="Due">
                      <Cell
                        label="Due date"
                        type="date"
                        placeholder="no date"
                        value={t.dueAt ? t.dueAt.slice(0, 10) : null}
                        onSave={(v) => void patch(t.id, { dueAt: v ? `${v}T00:00:00.000Z` : null })}
                      />
                    </td>
                    <td className="act">
                      <button
                        className="quiet"
                        aria-expanded={open === t.id}
                        onClick={() => setOpen(open === t.id ? null : t.id)}
                      >
                        Details
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {shown.length === 0 && (
            <p className="empty">
              {filter
                ? "No tasks with this status."
                : "Add your first task above. Finished tasks light up the route in gold."}
            </p>
          )}
        </div>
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
      </div>
      <p className="hint">
        <kbd>n</kbd> new task, <kbd>↑</kbd> <kbd>↓</kbd> move between titles, <kbd>Esc</kbd> close
        details.
      </p>
    </>
  );
}
