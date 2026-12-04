"use client";

import { Fragment, useCallback, useEffect, useState } from "react";
import { connectRealtime } from "@questline/realtime/client";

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

async function call<T>(url: string, method = "GET", body?: unknown): Promise<T> {
  const res = await fetch(url, {
    method,
    headers: body ? { "content-type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) throw new Error(`${method} ${url}: ${res.status}`);
  return res.status === 204 ? (undefined as T) : ((await res.json()) as T);
}

/** Text or number cell: saves on Enter or when focus leaves, only if the value changed. */
function Cell({
  value,
  onSave,
  type = "text",
  placeholder,
}: {
  value: string | number | null;
  onSave: (v: string) => void;
  type?: "text" | "number" | "date";
  placeholder?: string;
}) {
  const initial = value === null ? "" : String(value);
  const [draft, setDraft] = useState(initial);
  useEffect(() => setDraft(initial), [initial]);
  const commit = () => draft !== initial && onSave(draft);
  return (
    <input
      type={type}
      value={draft}
      placeholder={placeholder}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter") e.currentTarget.blur();
        if (e.key === "Escape") setDraft(initial);
      }}
    />
  );
}

function Detail({ taskId, tick }: { taskId: string; tick: number }) {
  const [comments, setComments] = useState<Comment[]>([]);
  const [history, setHistory] = useState<Revision[]>([]);
  const [text, setText] = useState("");

  useEffect(() => {
    void call<Comment[]>(`/api/tasks/${taskId}/comments`).then(setComments);
    void call<Revision[]>(`/api/tasks/${taskId}/history`).then(setHistory);
  }, [taskId, tick]);

  const send = async () => {
    if (!text.trim()) return;
    await call(`/api/tasks/${taskId}/comments`, "POST", { body: text });
    setText("");
  };

  return (
    <div className="detail">
      <div>
        <h3>Comments</h3>
        <ul>
          {comments.map((c) => (
            <li key={c.id}>
              {c.body}{" "}
              <span className="meta">
                {c.author.toLowerCase()}, {new Date(c.createdAt).toLocaleString()}
              </span>
            </li>
          ))}
          {comments.length === 0 && <li className="meta">No comments yet.</li>}
        </ul>
        <div className="bar">
          <input
            type="text"
            value={text}
            placeholder="Add a comment"
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && void send()}
          />
          <button onClick={() => void send()}>Send</button>
        </div>
      </div>
      <div>
        <h3>History</h3>
        <ul>
          {history.map((h) => (
            <li key={h.id}>
              {h.reason ?? "changed"}{" "}
              <span className="meta">
                {h.actor.toLowerCase()}, {new Date(h.createdAt).toLocaleString()}
              </span>
              {h.reason === "edited" && (
                <div className="meta">
                  {JSON.stringify(h.before)} → {JSON.stringify(h.after)}
                </div>
              )}
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

export function TodoTable({ initial, socketToken }: { initial: Task[]; socketToken: string }) {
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
        .catch(() => setError("Could not refresh.")),
    [],
  );

  // Any change from any screen, a device or the AI arrives as a signal; refetch through the API.
  useEffect(() => {
    const socket = connectRealtime(window.location.origin, socketToken);
    socket.on("task.changed", () => {
      void reload();
      setTick((t) => t + 1);
    });
    return () => void socket.close();
  }, [socketToken, reload]);

  const patch = async (id: string, fields: Record<string, unknown>) => {
    setError(null);
    try {
      await call(`/api/tasks/${id}`, "PATCH", fields);
    } catch {
      setError("Could not save that change.");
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

  const shown = filter ? tasks.filter((t) => t.status === filter) : tasks;

  return (
    <>
      <div className="bar">
        <input
          type="text"
          value={title}
          placeholder="New task, then Enter"
          onChange={(e) => setTitle(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && void add()}
        />
        <button className="primary" onClick={() => void add()}>
          Add
        </button>
        <select
          value={filter}
          onChange={(e) => setFilter(e.target.value as Status | "")}
          aria-label="Filter by status"
        >
          <option value="">All</option>
          {STATUSES.map((s) => (
            <option key={s} value={s}>
              {s.toLowerCase()}
            </option>
          ))}
        </select>
      </div>
      {error && <p className="error">{error}</p>}
      <table>
        <thead>
          <tr>
            <th>Status</th>
            <th>Task</th>
            <th>Game</th>
            <th>Project</th>
            <th>Est. (min)</th>
            <th>Prio</th>
            <th>Due</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {shown.map((t) => (
            <Fragment key={t.id}>
              <tr className={t.status === "DONE" ? "done" : undefined}>
                <td>
                  <select
                    value={t.status}
                    onChange={(e) => void patch(t.id, { status: e.target.value })}
                  >
                    {STATUSES.map((s) => (
                      <option key={s} value={s}>
                        {s.toLowerCase()}
                      </option>
                    ))}
                  </select>
                </td>
                <td className="title">
                  <Cell value={t.title} onSave={(v) => void patch(t.id, { title: v })} />
                </td>
                <td>
                  <Cell
                    value={t.gameKey}
                    placeholder="-"
                    onSave={(v) => void patch(t.id, { gameKey: v.trim() || null })}
                  />
                </td>
                <td>
                  <Cell
                    value={t.project}
                    placeholder="-"
                    onSave={(v) => void patch(t.id, { project: v.trim() || null })}
                  />
                </td>
                <td className="num">
                  <Cell
                    type="number"
                    value={t.estimateMin}
                    onSave={(v) => void patch(t.id, { estimateMin: v === "" ? null : Number(v) })}
                  />
                </td>
                <td className="num">
                  <Cell
                    type="number"
                    value={t.priority}
                    onSave={(v) => void patch(t.id, { priority: Number(v) || 0 })}
                  />
                </td>
                <td>
                  <Cell
                    type="date"
                    value={t.dueAt ? t.dueAt.slice(0, 10) : null}
                    onSave={(v) => void patch(t.id, { dueAt: v ? `${v}T00:00:00.000Z` : null })}
                  />
                </td>
                <td>
                  <button className="link" onClick={() => setOpen(open === t.id ? null : t.id)}>
                    {open === t.id ? "Close" : "Details"}
                  </button>
                  <button className="link danger" onClick={() => void remove(t.id)}>
                    Delete
                  </button>
                </td>
              </tr>
              {open === t.id && (
                <tr>
                  <td colSpan={8} style={{ padding: 0 }}>
                    <Detail taskId={t.id} tick={tick} />
                  </td>
                </tr>
              )}
            </Fragment>
          ))}
        </tbody>
      </table>
      {shown.length === 0 && <p className="empty">No tasks yet. Add one above.</p>}
    </>
  );
}
