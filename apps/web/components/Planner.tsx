"use client";

// The planner: your week as the template and your calendars make it (3.1), the template painted
// half-hour by half-hour (owner's choice), the ICS feeds you read, and the packer's blocks (3.3).
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import {
  cellsToWindows,
  SLOT,
  SLOTS,
  windowsToCells,
  type Cells,
  type Window,
} from "@questline/planner/availability";
import { addDays, dayAtUtc, dayIn, hhmm, wallClock } from "@questline/planner/time";
import type { PackSummary } from "@questline/planner/store";
import type { FeedView, PlannerState, WeekDay, WeekEvent } from "@/lib/planner";
import { openSocket } from "@/lib/socket";
import { PaintGrid, type Brush, type GridLayout } from "./PaintGrid";

export type PlannerTab = "week" | "template" | "tuning" | "calendars";
const TABS: Record<PlannerTab, string> = {
  week: "Week",
  template: "Template",
  tuning: "Tuning",
  calendars: "Calendars",
};
const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const STALE_MS = 60 * 60_000;

/** "3h 30m", "45m", "0m". */
export function duration(min: number): string {
  const m = Math.round(min);
  const h = Math.floor(m / 60);
  if (!h) return `${m}m`;
  return m % 60 ? `${h}h ${m % 60}m` : `${h}h`;
}

const dateLabel = (day: string, opts: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", ...opts }).format(dayAtUtc(day));

const clock = (iso: string, tz: string) => {
  const w = wallClock(new Date(iso), tz);
  return hhmm(w.hour * 60 + w.minute);
};

/** Where an instant falls in `day`, in minutes, held to the day. */
const minuteIn = (iso: string, day: string, tz: string) => {
  const at = new Date(iso);
  const d = dayIn(at, tz);
  if (d < day) return 0;
  if (d > day) return 1440;
  const w = wallClock(at, tz);
  return w.hour * 60 + w.minute;
};

const ago = (iso: string | null, now: number) => {
  if (!iso) return "not read yet";
  const min = Math.round((now - new Date(iso).getTime()) / 60_000);
  if (min < 1) return "read just now";
  if (min < 60) return `read ${min} min ago`;
  const h = Math.round(min / 60);
  return h < 48 ? `read ${h} h ago` : `read ${Math.round(h / 24)} days ago`;
};

const stale = (f: FeedView, now: number) =>
  !f.lastFetchedAt || now - new Date(f.lastFetchedAt).getTime() > STALE_MS;

async function send<T = unknown>(
  url: string,
  method: string,
  body?: unknown,
): Promise<{ ok: boolean; error?: string; data?: T }> {
  try {
    const res = await fetch(url, {
      method,
      headers: body === undefined ? undefined : { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (res.ok) return { ok: true, data: (await res.json().catch(() => undefined)) as T };
    const data = (await res.json().catch(() => ({}))) as { error?: string };
    return { ok: false, error: data.error ?? `Failed (${res.status}).` };
  } catch {
    return { ok: false, error: "No connection." };
  }
}

const browserZone = () => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || null;
  } catch {
    return null;
  }
};

export function Planner({
  initial,
  tab: initialTab,
  socketToken,
}: {
  initial: PlannerState;
  tab: PlannerTab;
  socketToken: string;
}) {
  const [data, setData] = useState(initial);
  const [tab, setTab] = useState<PlannerTab>(initialTab);
  const [now, setNow] = useState(() => Date.now());
  const start = useRef(initial.start);

  const load = useCallback(async (week = start.current) => {
    const res = await fetch(`/api/planner?week=${week}`).catch(() => null);
    if (!res?.ok) return;
    const next = (await res.json()) as PlannerState;
    start.current = next.start;
    setData(next);
    setNow(Date.now());
  }, []);

  // The URL keeps the tab and the week, so a reload or a shared link opens the same view.
  useEffect(() => {
    const q = new URLSearchParams();
    if (tab !== "week") q.set("tab", tab);
    if (data.start !== initial.start || new URLSearchParams(location.search).has("week")) {
      q.set("week", data.start);
    }
    const s = q.toString();
    history.replaceState(null, "", s ? `?${s}` : location.pathname);
  }, [tab, data.start, initial.start]);

  useEffect(() => {
    const { socket, release } = openSocket(socketToken);
    const changed = () => void load();
    socket.on("availability.changed", changed);
    socket.on("plan.changed", changed);
    return () => {
      socket.off("availability.changed", changed);
      socket.off("plan.changed", changed);
      release();
    };
  }, [socketToken, load]);

  // On first open: take this browser's zone if the account has none, and read calendars over an hour old.
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void (async () => {
      const zone = browserZone();
      if (!initial.tzSet && zone) {
        const r = await send("/api/planner/timezone", "PUT", { timezone: zone });
        if (r.ok) await load();
      }
      if (initial.feeds.some((f) => stale(f, Date.now()))) {
        const r = await send("/api/calendars/refresh", "POST", { stale: true });
        if (r.ok) await load();
      }
    })();
  }, [initial, load]);

  return (
    <>
      <div className="tabs" role="group" aria-label="Planner view">
        {(Object.keys(TABS) as PlannerTab[]).map((t) => (
          <button key={t} type="button" aria-pressed={tab === t} onClick={() => setTab(t)}>
            {TABS[t]}
            {t === "calendars" && <span className="n">{data.feeds.length}</span>}
          </button>
        ))}
      </div>
      {tab === "week" && <WeekView data={data} load={load} />}
      {tab === "template" && <TemplateView data={data} load={load} />}
      {tab === "tuning" && <TuningView data={data} load={load} />}
      {tab === "calendars" && <CalendarsView data={data} load={load} now={now} />}
    </>
  );
}

type ViewProps = { data: PlannerState; load: (week?: string) => Promise<void> };

function ZoneLine({ data, load }: ViewProps) {
  const zone = browserZone();
  const [error, setError] = useState<string | null>(null);
  return (
    <p className="hint">
      Times are in <b>{data.tz}</b>
      {!data.tzSet && ", the server's zone"}.{" "}
      {zone && zone !== data.tz && (
        <button
          type="button"
          className="quiet"
          onClick={async () => {
            const r = await send("/api/planner/timezone", "PUT", { timezone: zone });
            if (r.ok) await load();
            else setError(r.error ?? null);
          }}
        >
          Use {zone}
        </button>
      )}
      {error && <span className="error"> {error}</span>}
    </p>
  );
}

// ---------- Week ----------

function WeekView({ data, load }: ViewProps) {
  const [editing, setEditing] = useState<string | null>(null);
  const last = data.days[6]!.day;
  const label = `${dateLabel(data.start, { day: "numeric", month: "short" })} – ${dateLabel(last, {
    day: "numeric",
    month: "short",
    year: "numeric",
  })}`;
  const open = data.days.reduce((n, d) => n + d.openMin, 0);
  const work = data.days.reduce((n, d) => n + d.workMin, 0);
  const taken = data.days.reduce((n, d) => n + d.freeMin - d.openMin, 0);
  const planned = data.days.reduce(
    (n, d) => n + d.blocks.filter((b) => b.task).reduce((m, b) => m + minutesOf(b), 0),
    0,
  );
  const emptyTemplate = data.template.every((d) => d.length === 0);
  const beyond = data.start > addDays(data.today, 56);

  return (
    <>
      <nav className="week-nav" aria-label="Week">
        <span className="label">{label}</span>
        <button
          type="button"
          className="btn ghost"
          onClick={() => void load(addDays(data.start, -7))}
        >
          Previous
        </button>
        <button
          type="button"
          className="btn ghost"
          disabled={data.days.some((d) => d.day === data.today)}
          onClick={() => void load(data.today)}
        >
          This week
        </button>
        <button
          type="button"
          className="btn ghost"
          onClick={() => void load(addDays(data.start, 7))}
        >
          Next
        </button>
      </nav>
      <dl className="stats">
        <div className="stat">
          <dt>Free to play</dt>
          <dd className="green">{duration(open)}</dd>
        </div>
        <div className="stat">
          <dt>Taken by events</dt>
          <dd>{duration(taken)}</dd>
        </div>
        <div className="stat">
          <dt>Work</dt>
          <dd className="amber">{duration(work)}</dd>
        </div>
        <div className="stat">
          <dt>Planned</dt>
          <dd>{duration(planned)}</dd>
        </div>
      </dl>
      <ZoneLine data={data} load={load} />
      <PlanBar load={load} settings={data.settings} />
      {emptyTemplate && (
        <p className="hint">
          Nothing painted yet, so every play day is free from {hhmm(data.settings.playFromMin)} to{" "}
          {hhmm(data.settings.playToMin)}. Paint your work and the time you are unavailable under
          Template, and shape the plan under Tuning.
        </p>
      )}
      {beyond && <p className="hint">Calendar events are read up to eight weeks ahead.</p>}
      {data.days.map((d) => (
        <DayBlock
          key={d.day}
          day={d}
          data={data}
          load={load}
          editing={editing === d.day}
          setEditing={(on) => setEditing(on ? d.day : null)}
        />
      ))}
    </>
  );
}

const WINDOW_NAME = { free: "Free time", work: "Work", busy: "Unavailable" } as const;
const WINDOW_TAG = { free: "Free", work: "Work", busy: "Off" } as const;

type Item =
  | { type: "window"; sort: number; w: WeekDay["windows"][number] }
  | { type: "event"; sort: number; e: WeekEvent }
  | { type: "block"; sort: number; b: WeekDay["blocks"][number] };

const minutesOf = (b: { startsAt: string; endsAt: string }) =>
  (new Date(b.endsAt).getTime() - new Date(b.startsAt).getTime()) / 60_000;

const STATUS: Record<string, string> = {
  PLANNED: "Planned",
  ACTIVE: "Now",
  DONE: "Done",
  SKIPPED: "Skipped",
};

/** Plans today and the next six days (3.3), and says what did not fit. */
/** The settings in one line, for the Plan bar. */
function settingsLine(s: PlannerState["settings"]): string {
  const days = s.playDays.every(Boolean)
    ? "every day"
    : s.playDays
        .map((on, i) => (on ? WEEKDAYS[i] : null))
        .filter(Boolean)
        .join(", ") || "no day";
  return [
    `${hhmm(s.playFromMin)}–${hhmm(s.playToMin)}, ${days}`,
    s.maxPerDayMin === null ? "no daily limit" : `${duration(s.maxPerDayMin)} a day at most`,
    s.capPerGameMin === null ? "no limit per game" : `${duration(s.capPerGameMin)} a game`,
    `a ${duration(s.breakMin)} break after ${duration(s.breakAfterMin)}`,
    s.mode === "spread" ? "spread over the week" : "one task at a time",
  ].join(" · ");
}

function PlanBar({
  load,
  settings,
}: {
  load: ViewProps["load"];
  settings: PlannerState["settings"];
}) {
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<PackSummary | null>(null);
  const [error, setError] = useState<string | null>(null);
  const run = async () => {
    setBusy(true);
    setError(null);
    const r = await send<PackSummary>("/api/planner/pack", "POST");
    setBusy(false);
    if (!r.ok || !r.data) return setError(r.error ?? "Failed.");
    setResult(r.data);
    await load();
  };
  const due = result?.unplaced.filter((u) => u.reason === "due") ?? [];
  const room = result?.unplaced.filter((u) => u.reason === "room") ?? [];
  return (
    <div className="plan-bar">
      <div className="day-actions">
        <button type="button" className="btn" disabled={busy} onClick={() => void run()}>
          {busy ? "Planning…" : "Plan the next 7 days"}
        </button>
        <span className="hint">
          Open tasks fill your free time: {settingsLine(settings)} (change it under Tuning). It
          plans again every night; done and started blocks stay.
        </span>
        {error && <span className="error">{error}</span>}
      </div>
      {result && (
        <div className="plan-result" role="status">
          <p>
            Planned {duration(result.plannedMin)} of tasks from{" "}
            {dateLabel(result.from, { weekday: "short", day: "numeric", month: "short" })} to{" "}
            {dateLabel(result.to, { weekday: "short", day: "numeric", month: "short" })}.
            {result.plannedMin === 0 && " Add tasks with an estimate on the TODO page to fill it."}
          </p>
          {due.length > 0 && (
            <ul className="plan-warn">
              {due.map((u) => (
                <li key={u.taskId}>
                  <b>{u.title}</b>: {duration(u.minutes)} short before it is due.
                </li>
              ))}
            </ul>
          )}
          {room.length > 0 && (
            <p className="hint">
              {room.length} task{room.length > 1 ? "s" : ""} (
              {duration(room.reduce((n, u) => n + u.minutes, 0))}) did not fit in these days.
            </p>
          )}
        </div>
      )}
    </div>
  );
}

function DayBlock({
  day,
  data,
  load,
  editing,
  setEditing,
}: ViewProps & { day: WeekDay; editing: boolean; setEditing: (on: boolean) => void }) {
  const tz = data.tz;
  // Once a day is planned its blocks stand for its windows.
  const planned = day.blocks.length > 0;
  const items: Item[] = [
    ...(planned
      ? day.blocks.map((b): Item => ({
          type: "block",
          sort: minuteIn(b.startsAt, day.day, tz),
          b,
        }))
      : // Unavailable time shows in the strip only; the list keeps free time and work.
        day.windows
          .filter((w) => w.kind !== "busy")
          .map((w): Item => ({ type: "window", sort: w.startMin, w }))),
    ...day.events.map((e): Item => ({
      type: "event",
      sort: e.allDay ? -1 : minuteIn(e.startsAt, day.day, tz),
      e,
    })),
  ].sort((a, b) => a.sort - b.sort || (a.type === "event" ? 1 : -1));
  const [error, setError] = useState<string | null>(null);

  const reset = async () => {
    const r = await send(`/api/planner/days/${day.day}`, "DELETE");
    if (r.ok) await load();
    else setError(r.error ?? null);
  };

  return (
    <section aria-label={dateLabel(day.day, { weekday: "long", day: "numeric", month: "long" })}>
      <div className="section-head">
        <h2>
          {WEEKDAYS[day.weekday]} <em>{dateLabel(day.day, { day: "numeric", month: "short" })}</em>
          <span className="day-tags">
            {day.day === data.today && <span className="tag on">Today</span>}
            {day.changed && <span className="tag next">Changed</span>}
          </span>
        </h2>
        <span className="mono">{duration(day.openMin)} free</span>
      </div>
      <DayStrip day={day} tz={tz} />
      {day.note && <p className="hint">{day.note}</p>}
      {items.length ? (
        <ul className="rows">
          {items.map((it) =>
            it.type === "block" ? (
              <BlockRow key={`b${it.b.id}`} b={it.b} tz={tz} load={load} />
            ) : it.type === "window" ? (
              <li key={`w${it.w.startMin}`} className={`slot-${it.w.kind}`}>
                <span className="when">
                  {hhmm(it.w.startMin)} – {hhmm(it.w.endMin)}
                </span>
                <span className="what">
                  <b>{WINDOW_NAME[it.w.kind]}</b>
                  {it.w.kind === "free" && it.w.busyMin > 0 && (
                    <small>{duration(it.w.busyMin)} taken by events</small>
                  )}
                </span>
                <span
                  className={`tag${it.w.kind === "free" ? " on" : it.w.kind === "work" ? " next" : ""}`}
                >
                  {WINDOW_TAG[it.w.kind]}
                </span>
              </li>
            ) : (
              <li key={`e${it.e.id}`} className={it.e.busy && !it.e.allDay ? "fixed" : "shown"}>
                <span className="when">
                  {it.e.allDay
                    ? "All day"
                    : `${clock(it.e.startsAt, tz)} – ${clock(it.e.endsAt, tz)}`}
                </span>
                <span className="what">
                  <b>{it.e.title}</b>
                  {it.e.feed && <small>{it.e.feed}</small>}
                </span>
                <span className={`tag${it.e.busy && !it.e.allDay ? " warn" : ""}`}>
                  {it.e.allDay ? "All day" : it.e.busy ? "Busy" : "Shown"}
                </span>
              </li>
            ),
          )}
        </ul>
      ) : (
        <p className="empty">
          {data.settings.playDays[day.weekday] ? "Nothing free this day." : "Not a play day."}
        </p>
      )}
      {editing ? (
        <DayEditor day={day} load={load} close={() => setEditing(false)} />
      ) : (
        <div className="day-actions">
          <button type="button" className="quiet" onClick={() => setEditing(true)}>
            Change this day
          </button>
          {day.changed && (
            <button type="button" className="quiet" onClick={() => void reset()}>
              Back to template
            </button>
          )}
          {error && <span className="error">{error}</span>}
        </div>
      )}
    </section>
  );
}

function BlockRow({
  b,
  tz,
  load,
}: {
  b: WeekDay["blocks"][number];
  tz: string;
  load: ViewProps["load"];
}) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const nowMs = Date.now();
  const going =
    b.status === "ACTIVE" ||
    (b.status === "PLANNED" &&
      new Date(b.startsAt).getTime() <= nowMs &&
      new Date(b.endsAt).getTime() > nowMs);
  const work = !b.task;
  const cls = [
    work ? "slot-work" : "block",
    going ? "active" : "",
    b.status === "SKIPPED" ? "shown" : "",
  ]
    .filter(Boolean)
    .join(" ");
  const undo = async () => {
    setBusy(true);
    const r = await send(`/api/planner/blocks/${b.id}/revert`, "POST");
    setBusy(false);
    if (r.ok) await load();
    else setError(r.error ?? null);
  };
  return (
    <li className={cls}>
      <span className="when">
        {clock(b.startsAt, tz)} – {clock(b.endsAt, tz)}
      </span>
      <span className="what">
        <b>{b.kind}</b>
        {b.goal && <small>{b.goal}</small>}
        {b.task && b.aiGoal && b.goal !== b.task.title && (
          <small className="line">For: {b.task.title}</small>
        )}
        {b.successCriterion && <small className="line">Done when: {b.successCriterion}</small>}
        {b.checkIn && <small className="line">Check-in: {b.checkIn}</small>}
        {b.aiGoal && (
          <small className="line ai-goal">
            Goal by the AI.{" "}
            <button type="button" className="quiet" disabled={busy} onClick={() => void undo()}>
              Undo
            </button>
            {error && <span className="error"> {error}</span>}
          </small>
        )}
      </span>
      <span className={`tag${work ? " next" : going ? " on" : ""}`}>
        {work ? "Work" : going ? "Now" : (STATUS[b.status] ?? b.status)}
      </span>
    </li>
  );
}

/** The day at a glance: windows, blocks, and the events that take time out of them. */
function DayStrip({ day, tz }: { day: WeekDay; tz: string }) {
  const pct = (m: number) => `${(m / 1440) * 100}%`;
  const span = (from: number, to: number) => ({
    left: pct(from),
    width: pct(Math.max(0, to - from)),
  });
  return (
    <>
      <div className="day-strip" aria-hidden="true">
        {day.windows.map((w) => (
          <span key={w.startMin} className={`slot-${w.kind}`} style={span(w.startMin, w.endMin)} />
        ))}
        {day.blocks.map((b) => (
          <span
            key={b.id}
            className={b.task ? "block" : "block-work"}
            style={span(minuteIn(b.startsAt, day.day, tz), minuteIn(b.endsAt, day.day, tz))}
          />
        ))}
        {day.events
          .filter((e) => e.busy && !e.allDay)
          .map((e) => (
            <span
              key={e.id}
              className="busy"
              style={span(minuteIn(e.startsAt, day.day, tz), minuteIn(e.endsAt, day.day, tz))}
            />
          ))}
      </div>
      <div className="day-strip-scale" aria-hidden="true">
        <span>00</span>
        <span>06</span>
        <span>12</span>
        <span>18</span>
        <span>24</span>
      </div>
    </>
  );
}

const HOURS_ACROSS = 6;
const DAY_LAYOUT: GridLayout = {
  rows: 4,
  cols: (HOURS_ACROSS * 60) / SLOT,
  across: true,
  at: (r, c) => [0, r * ((HOURS_ACROSS * 60) / SLOT) + c],
  rowLabel: (r) => hhmm(r * HOURS_ACROSS * 60),
  // Hours after the row's start, on every other cell: each cell is half an hour.
  colLabel: (c) => (c % 2 === 0 ? `+${c / 2}h` : ""),
  markTop: () => true,
  cellLabel: (r, c) => hhmm((r * ((HOURS_ACROSS * 60) / SLOT) + c) * SLOT),
};

function Brushes({ brush, setBrush }: { brush: Brush; setBrush: (b: Brush) => void }) {
  const names: Record<Brush, string> = {
    work: "Work",
    busy: "Unavailable",
    erase: "Free (erase)",
  };
  return (
    <>
      {(Object.keys(names) as Brush[]).map((b) => (
        <button key={b} type="button" aria-pressed={brush === b} onClick={() => setBrush(b)}>
          <span className={`swatch slot-${b}`} aria-hidden="true" />
          {names[b]}
        </button>
      ))}
    </>
  );
}

/** Gives one date its own windows, painted like the template (owner's choice: an exception replaces the day). */
function DayEditor({
  day,
  load,
  close,
}: {
  day: WeekDay;
  load: ViewProps["load"];
  close: () => void;
}) {
  const [lanes, setLanes] = useState<Cells[]>(() => [
    windowsToCells(day.windows.flatMap((w) => (w.kind === "free" ? [] : [{ ...w, kind: w.kind }]))),
  ]);
  const [brush, setBrush] = useState<Brush>("busy");
  const [note, setNote] = useState(day.note ?? "");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const save = async (windows: Window[]) => {
    setSaving(true);
    const r = await send(`/api/planner/days/${day.day}`, "PUT", {
      windows,
      note: note.trim() || null,
    });
    setSaving(false);
    if (!r.ok) return setError(r.error ?? null);
    await load();
    close();
  };

  return (
    <div className="day-edit">
      <div className="brush">
        <Brushes brush={brush} setBrush={setBrush} />
      </div>
      <PaintGrid
        label={`Windows for ${day.day}`}
        lanes={lanes}
        layout={DAY_LAYOUT}
        brush={brush}
        onPaint={setLanes}
      />
      <label>
        Note (optional)
        <input
          type="text"
          value={note}
          maxLength={120}
          placeholder="Late shift, holiday…"
          onChange={(e) => setNote(e.target.value)}
        />
      </label>
      <div className="day-actions">
        <button
          type="button"
          className="btn"
          disabled={saving}
          onClick={() => void save(cellsToWindows(lanes[0]!))}
        >
          Save this day
        </button>
        <button
          type="button"
          className="btn ghost"
          disabled={saving}
          onClick={() => void save([{ startMin: 0, endMin: 1440, kind: "busy" }])}
        >
          Unavailable all day
        </button>
        <button type="button" className="quiet" onClick={close}>
          Cancel
        </button>
        {error && <span className="error">{error}</span>}
      </div>
    </div>
  );
}

// ---------- Template ----------

function TemplateView({ data, load }: ViewProps) {
  const saved = data.template.map(windowsToCells);
  const [draft, setDraft] = useState<Cells[] | null>(null);
  const [brush, setBrush] = useState<Brush>("busy");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const lanes = draft ?? saved;
  const { playFromMin, playToMin, playDays } = data.settings;
  const todayWd = data.days.find((d) => d.day === data.today)?.weekday;

  const total = (cells: Cells, weekday: number) => {
    // Free: unpainted half-hours inside the play hours, on play days.
    const free = playDays[weekday]
      ? cells.filter((c, i) => !c && i * SLOT >= playFromMin && (i + 1) * SLOT <= playToMin)
          .length * SLOT
      : 0;
    const work = cells.filter((c) => c === "work").length * SLOT;
    return (
      [free && `${duration(free)} free`, work && `${duration(work)} work`]
        .filter(Boolean)
        .join(" · ") || "–"
    );
  };

  const layout: GridLayout = {
    rows: SLOTS,
    cols: 7,
    at: (r, c) => [c, r],
    rowLabel: (r) => (r % 2 === 0 ? hhmm(r * SLOT) : null),
    markTop: (r) => r % 2 === 0,
    cellLabel: (r, c) => `${WEEKDAYS[c]} ${hhmm(r * SLOT)}`,
    colLabel: (c) => WEEKDAYS[c]!,
    colToday: (c) => c === todayWd,
    footer: (c) => total(lanes[c]!, c),
  };

  const save = async () => {
    if (!draft) return;
    setSaving(true);
    const r = await send("/api/planner/template", "PUT", { days: draft.map(cellsToWindows) });
    setSaving(false);
    if (!r.ok) return setError(r.error ?? null);
    setError(null);
    await load();
    setDraft(null);
  };

  const copyMonday = () =>
    setDraft((prev) => {
      const base = prev ?? saved;
      return base.map((lane, i) => (i >= 1 && i <= 4 ? [...base[0]!] : lane));
    });

  return (
    <>
      <p className="summary">
        Everything is free unless you paint it. Paint your work hours and the time you are
        unavailable (sleep, meals, anything else). Free time counts from {hhmm(playFromMin)} to{" "}
        {hhmm(playToMin)} on play days (Tuning). Each week starts from this; a date can differ from
        it under Week. Work hours are hard: the planner never puts anything in them.
      </p>
      <ZoneLine data={data} load={load} />
      <div className="brush">
        <Brushes brush={brush} setBrush={setBrush} />
        <span className="spacer" />
        <button
          type="button"
          className="btn"
          disabled={!draft || saving}
          onClick={() => void save()}
        >
          Save template
        </button>
      </div>
      <div className="day-actions">
        <button type="button" className="quiet" onClick={copyMonday}>
          Copy Monday to Tuesday–Friday
        </button>
        <button
          type="button"
          className="quiet danger"
          onClick={() => setDraft(Array.from({ length: 7 }, () => windowsToCells([])))}
        >
          Clear all (all free)
        </button>
        {draft && (
          <button type="button" className="quiet" onClick={() => setDraft(null)}>
            Undo changes
          </button>
        )}
        {draft && <span className="tag next">Not saved</span>}
        {error && <span className="error">{error}</span>}
      </div>
      <p className="hint">
        Press and drag to paint. Start on a painted cell to erase. On a phone, scroll from the
        times.
      </p>
      <PaintGrid
        label="Weekly template"
        lanes={lanes}
        layout={layout}
        brush={brush}
        onPaint={(update) => setDraft((prev) => update(prev ?? saved))}
      />
    </>
  );
}

// ---------- Tuning ----------

type Settings = PlannerState["settings"];
const DEFAULTS: Settings = {
  playFromMin: 600,
  playToMin: 1380,
  playDays: [true, true, true, true, true, true, true],
  maxPerDayMin: 360,
  capPerGameMin: 180,
  breakAfterMin: 90,
  breakMin: 30,
  minBlockMin: 30,
  mode: "focus",
};
const NEVER = 1440;

/** One row of buttons; the pressed one is the current value. */
function Choices<T extends string | number | null>({
  label,
  value,
  options,
  onPick,
}: {
  label: string;
  value: T;
  options: [T, string][];
  onPick: (v: T) => void;
}) {
  return (
    <div className="row">
      <span>{label}</span>
      <div className="choices" role="group" aria-label={label}>
        {options.map(([v, name]) => (
          <button
            key={String(v)}
            type="button"
            aria-pressed={value === v}
            onClick={() => onPick(v)}
          >
            {name}
          </button>
        ))}
      </div>
    </div>
  );
}

const hoursOf = (mins: number[]) => mins.map((m): [number, string] => [m, duration(m)]);

/** How the packer spreads tasks over days and hours (3.4.1). */
function TuningView({ data, load }: ViewProps) {
  const [draft, setDraft] = useState<Settings | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const s = draft ?? data.settings;
  const set = (patch: Partial<Settings>) => {
    setDone(null);
    setDraft({ ...s, ...patch });
  };
  const same = (a: Settings, b: Settings) => JSON.stringify(a) === JSON.stringify(b);
  const changed = draft !== null && !same(draft, data.settings);

  const save = async (andPlan: boolean) => {
    setBusy(true);
    setError(null);
    const r = await send("/api/planner/settings", "PUT", s);
    if (!r.ok) {
      setBusy(false);
      return setError(r.error ?? "Failed.");
    }
    let note = "Saved.";
    if (andPlan) {
      const p = await send<PackSummary>("/api/planner/pack", "POST");
      note =
        p.ok && p.data
          ? `Saved, and planned ${duration(p.data.plannedMin)} of tasks.`
          : "Saved; planning failed.";
    }
    setBusy(false);
    setDraft(null);
    setDone(note);
    await load();
  };

  const times = (from: number, to: number) =>
    Array.from({ length: (to - from) / SLOT + 1 }, (_, i) => from + i * SLOT);
  const setDays = (days: boolean[]) => set({ playDays: days });

  return (
    <>
      <p className="summary">
        Shape how the planner spreads your tasks. Changes apply the next time it plans: press Save
        and plan, or wait for the nightly plan. A task can also be kept to some days and hours, in
        its details on the TODO page.
      </p>
      <div className="tune">
        <div className="row">
          <span>Play hours</span>
          <div className="choices">
            <label>
              From{" "}
              <select
                value={s.playFromMin}
                onChange={(e) => set({ playFromMin: Number(e.target.value) })}
              >
                {times(0, 1410).map((m) => (
                  <option key={m} value={m}>
                    {hhmm(m)}
                  </option>
                ))}
              </select>
            </label>
            <label>
              to{" "}
              <select
                value={s.playToMin}
                onChange={(e) => set({ playToMin: Number(e.target.value) })}
              >
                {times(30, 1440).map((m) => (
                  <option key={m} value={m}>
                    {hhmm(m)}
                  </option>
                ))}
              </select>
            </label>
            {[
              [600, 1380, "Day 10–23"],
              [1080, 1440, "Evenings 18–24"],
              [0, 1440, "Any time"],
            ].map(([from, to, name]) => (
              <button
                key={String(name)}
                type="button"
                aria-pressed={s.playFromMin === from && s.playToMin === to}
                onClick={() => set({ playFromMin: from as number, playToMin: to as number })}
              >
                {name}
              </button>
            ))}
          </div>
        </div>
        <div className="row">
          <span>Play days</span>
          <div className="choices" role="group" aria-label="Play days">
            {WEEKDAYS.map((d, i) => (
              <button
                key={d}
                type="button"
                aria-pressed={s.playDays[i]}
                onClick={() => setDays(s.playDays.map((on, j) => (j === i ? !on : on)))}
              >
                {d}
              </button>
            ))}
            <button type="button" className="quiet" onClick={() => setDays(Array(7).fill(true))}>
              Every day
            </button>
            <button
              type="button"
              className="quiet"
              onClick={() => setDays([true, true, true, true, true, false, false])}
            >
              Weekdays
            </button>
            <button
              type="button"
              className="quiet"
              onClick={() => setDays([false, false, false, false, false, true, true])}
            >
              Weekends
            </button>
          </div>
        </div>
        <Choices
          label="Most tasks a day"
          value={s.maxPerDayMin}
          options={[...hoursOf([120, 240, 360, 480, 600]), [null, "No limit"]]}
          onPick={(v) => set({ maxPerDayMin: v })}
        />
        <Choices
          label="Most a game (or project) a day"
          value={s.capPerGameMin}
          options={[...hoursOf([60, 120, 180, 240, 360]), [null, "No limit"]]}
          onPick={(v) => set({ capPerGameMin: v })}
        />
        <Choices
          label="Break after"
          value={s.breakAfterMin}
          options={[...hoursOf([60, 90, 120, 180]), [NEVER, "Never"]]}
          onPick={(v) => set({ breakAfterMin: v, minBlockMin: Math.min(s.minBlockMin, v) })}
        />
        <Choices
          label="Break length"
          value={s.breakMin}
          options={hoursOf([30, 60, 90, 120])}
          onPick={(v) => set({ breakMin: v })}
        />
        <Choices
          label="Shortest block"
          value={s.minBlockMin}
          options={hoursOf([30, 60, 90, 120]).filter(([m]) => m <= s.breakAfterMin)}
          onPick={(v) => set({ minBlockMin: v })}
        />
        <Choices
          label="Spread"
          value={s.mode}
          options={[
            ["focus", "One task at a time"],
            ["spread", "A bit of each, every day"],
          ]}
          onPick={(v) => set({ mode: v })}
        />
      </div>
      <div className="day-actions">
        <button type="button" className="btn" disabled={busy} onClick={() => void save(true)}>
          Save and plan
        </button>
        <button
          type="button"
          className="btn ghost"
          disabled={busy || !changed}
          onClick={() => void save(false)}
        >
          Save
        </button>
        <button type="button" className="quiet" onClick={() => set(DEFAULTS)}>
          Back to defaults
        </button>
        {changed && (
          <button type="button" className="quiet" onClick={() => setDraft(null)}>
            Undo changes
          </button>
        )}
        {changed && <span className="tag next">Not saved</span>}
        {done && <span className="hint">{done}</span>}
        {error && <span className="error">{error}</span>}
      </div>
    </>
  );
}

// ---------- Calendars ----------

function CalendarsView({ data, load, now }: ViewProps & { now: number }) {
  const [url, setUrl] = useState("");
  const [name, setName] = useState("");
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const add = async (e: FormEvent) => {
    e.preventDefault();
    setAdding(true);
    const r = await send("/api/calendars", "POST", {
      url,
      ...(name.trim() ? { name: name.trim() } : {}),
    });
    setAdding(false);
    if (!r.ok) return setError(r.error ?? null);
    setError(null);
    setUrl("");
    setName("");
    await load();
  };

  return (
    <>
      <p className="summary">
        Calendars you subscribe to by link (ICS), read only: Questline never writes to them. Events
        are read from a week back to eight weeks ahead, again when you open the planner if over an
        hour old. Timed events take their time; all-day events and those marked free only show
        (owner&apos;s choice).
      </p>
      {data.feeds.length ? (
        <ul className="feeds">
          {data.feeds.map((f) => (
            <FeedRow key={f.id} feed={f} now={now} load={load} />
          ))}
        </ul>
      ) : (
        <p className="empty">No calendars yet.</p>
      )}
      <form className="add-feed" onSubmit={(e) => void add(e)}>
        <input
          type="text"
          value={name}
          maxLength={60}
          placeholder="Name (optional)"
          aria-label="Calendar name"
          onChange={(e) => setName(e.target.value)}
        />
        <input
          type="url"
          inputMode="url"
          required
          value={url}
          placeholder="https://… or webcal://… (.ics)"
          aria-label="Calendar link"
          autoComplete="off"
          spellCheck={false}
          onChange={(e) => setUrl(e.target.value)}
        />
        <button type="submit" className="btn" disabled={adding || !url.trim()}>
          {adding ? "Reading…" : "Add calendar"}
        </button>
      </form>
      {error && <p className="error">{error}</p>}
      <PlanFeedBox />
      <p className="hint">
        Google Calendar: Settings, your calendar, Integrate calendar, Secret address in iCal format.
        Outlook: Settings, Calendar, Shared calendars, Publish a calendar, ICS. Apple: share the
        calendar as Public and copy its link. The link is a secret: Questline keeps it and never
        shows it back whole.
      </p>
    </>
  );
}

/** The private link that publishes the plan as a calendar. It is shown once, when made. */
function PlanFeedBox() {
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [link, setLink] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetch("/api/plan/feed")
      .then((r) => r.json() as Promise<{ enabled: boolean }>)
      .then((d) => setEnabled(d.enabled))
      .catch(() => setEnabled(false));
  }, []);

  const make = async () => {
    if (enabled && !window.confirm("A new link stops the old one from working. Continue?")) return;
    setBusy(true);
    try {
      const res = await fetch("/api/plan/feed", { method: "POST" });
      if (!res.ok) throw new Error();
      setLink(((await res.json()) as { url: string }).url);
      setEnabled(true);
      setError(null);
    } catch {
      setError("Could not make the link.");
    }
    setBusy(false);
  };
  const stop = async () => {
    setBusy(true);
    const r = await send("/api/plan/feed", "DELETE");
    setBusy(false);
    if (!r.ok) return setError(r.error ?? null);
    setEnabled(false);
    setLink(null);
    setError(null);
  };
  const copy = async () => {
    if (!link) return;
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
    } catch {
      setError("Copy it by hand.");
    }
  };

  return (
    <section className="plan-feed">
      <h3>Your plan as a calendar</h3>
      <p className="summary">
        A private link that shows your planned blocks in any calendar app (subscribe by URL). Anyone
        with the link can read your plan, so keep it to yourself.
      </p>
      {link && (
        <div className="add-feed">
          <input
            type="text"
            readOnly
            value={link}
            aria-label="Plan calendar link"
            onFocus={(e) => e.target.select()}
          />
          <button type="button" className="btn" onClick={() => void copy()}>
            {copied ? "Copied" : "Copy"}
          </button>
        </div>
      )}
      {link && (
        <p className="hint">
          This is the only time the link is shown. Make a new one if you lose it.
        </p>
      )}
      {enabled !== null && (
        <p>
          <button type="button" className="btn" disabled={busy} onClick={() => void make()}>
            {enabled ? "Make a new link" : "Make a link"}
          </button>{" "}
          {enabled && (
            <button type="button" className="btn" disabled={busy} onClick={() => void stop()}>
              Turn off
            </button>
          )}
        </p>
      )}
      {error && <p className="error">{error}</p>}
    </section>
  );
}

function FeedRow({ feed, now, load }: { feed: FeedView; now: number; load: ViewProps["load"] }) {
  const [renaming, setRenaming] = useState(false);
  const [name, setName] = useState(feed.name);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const act = async (fn: () => Promise<{ ok: boolean; error?: string }>) => {
    setBusy(true);
    const r = await fn();
    setBusy(false);
    if (!r.ok) return setError(r.error ?? null);
    setError(null);
    await load();
  };

  return (
    <li>
      {renaming ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void act(() => send(`/api/calendars/${feed.id}`, "PATCH", { name })).then(() =>
              setRenaming(false),
            );
          }}
        >
          <input
            type="text"
            value={name}
            maxLength={60}
            required
            aria-label="Calendar name"
            autoFocus
            onChange={(e) => setName(e.target.value)}
          />
        </form>
      ) : (
        <span>
          <b>{feed.name}</b> <span className="link">{feed.link}</span>
        </span>
      )}
      <span className="actions">
        {renaming ? (
          <button type="button" className="quiet" onClick={() => setRenaming(false)}>
            Cancel
          </button>
        ) : (
          <>
            <button
              type="button"
              className="quiet"
              disabled={busy}
              onClick={() =>
                void act(() => send("/api/calendars/refresh", "POST", { id: feed.id }))
              }
            >
              {busy ? "Reading…" : "Read now"}
            </button>
            <button type="button" className="quiet" onClick={() => setRenaming(true)}>
              Rename
            </button>
            <button
              type="button"
              className="quiet danger"
              disabled={busy}
              onClick={() => {
                if (
                  confirm(
                    `Remove ${feed.name} and its events from Questline? The calendar itself is not touched.`,
                  )
                ) {
                  void act(() => send(`/api/calendars/${feed.id}`, "DELETE"));
                }
              }}
            >
              Remove
            </button>
          </>
        )}
      </span>
      <span className="status">
        {ago(feed.lastFetchedAt, now)} · {feed.eventCount}{" "}
        {feed.eventCount === 1 ? "event" : "events"}
        {feed.lastError && <span className="error"> · {feed.lastError}</span>}
        {error && <span className="error"> · {error}</span>}
      </span>
    </li>
  );
}
