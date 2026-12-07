"use client";

// The camo matrix: one row per weapon, grouped by class, and a weapon's full ladder under its row.
// The state is the camos the player has and their challenge counts; gates and what is open follow
// from the pack's rules.
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  affected,
  buildGraph,
  bump,
  CLASSES,
  COMPLETIONIST,
  countTarget,
  evaluate,
  GATES,
  MASTERY,
  PRESTIGE,
  ref,
  WEAPONS,
  type ClassId,
  type Mode,
  type NodeState,
  type Weapon,
} from "@questline/mw4";
import type { Counts } from "@/lib/camos";
import type { PendingReading } from "@/lib/readings";
import { openSocket } from "@/lib/socket";
import { Readings } from "./Readings";

const MODE_LABEL: Record<Mode, string> = { mp: "Multiplayer", dmz: "DMZ", wz: "Warzone" };
const STATE_LABEL = { done: "done", open: "open", locked: "locked" } as const;

type States = Map<string, NodeState>;
type Toggle = (r: string, done: boolean) => void;
/** The counter of a camo in a mode, or undefined when there is nothing to count. */
type CounterOf = (r: string, mode: Mode) => { count: number; target: number } | undefined;
type Add = (r: string, mode: Mode, delta: number) => void;

const STEPS = [-1, 1, 5, 10];
const STEP_KEYS: Record<string, number> = { "1": 1, "5": 5, "0": 10, "-": -1 };

function Mark({ state }: { state: NodeState["state"] }) {
  return (
    <svg viewBox="0 0 20 20" fill="none" aria-hidden="true">
      {state === "done" && (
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
      {state === "open" && (
        <circle cx="10" cy="10" r="7" style={{ stroke: "var(--ink)" }} strokeWidth="1.6" />
      )}
      {state === "locked" && <circle cx="10" cy="10" r="2.5" style={{ fill: "var(--faint)" }} />}
    </svg>
  );
}

/** A camo as a button: tap to mark it, tap again to undo. */
function Camo({
  id,
  label,
  detail,
  states,
  toggle,
  compact,
}: {
  id: string;
  label: string;
  detail?: string;
  states: States;
  toggle: Toggle;
  compact?: boolean;
}) {
  const state = states.get(id)?.state ?? "locked";
  const done = state === "done";
  return (
    <button
      type="button"
      className={`camo ${state}${compact ? " compact" : ""}`}
      aria-pressed={done}
      aria-label={`${label}: ${STATE_LABEL[state]}`}
      title={done ? "Tap to undo" : "Tap to mark done"}
      onClick={() => toggle(id, !done)}
    >
      <Mark state={state} />
      {!compact && (
        <span>
          <b>{label}</b>
          {detail && <small>{detail}</small>}
        </span>
      )}
    </button>
  );
}

/**
 * A challenge camo with its counter. With the focus anywhere on the card, 1, 5 and 0 add 1, 5 and
 * 10, and - takes 1 back.
 */
function CountCard({
  mode,
  counterOf,
  add,
  ...camo
}: Parameters<typeof Camo>[0] & { mode: Mode; counterOf: CounterOf; add: Add }) {
  const counter = counterOf(camo.id, mode);
  const done = camo.states.get(camo.id)?.state === "done";
  if (!counter) return <Camo {...camo} />;
  const { count, target } = counter;
  const step = (card: Element, delta: number) => {
    // The buttons go away once the target is reached; keep the focus on the camo.
    if (count + delta >= target) card.querySelector<HTMLButtonElement>("button.camo")?.focus();
    add(camo.id, mode, delta);
  };
  return (
    <div
      className="camo-card"
      onKeyDown={(e) => {
        const delta = STEP_KEYS[e.key];
        if (!delta || done || e.ctrlKey || e.metaKey || e.altKey) return;
        e.preventDefault();
        step(e.currentTarget, delta);
      }}
    >
      <Camo {...camo} />
      {!done && (
        <div className="counter">
          <span aria-live="polite">
            {count}/{target}
          </span>
          {STEPS.map((d) => (
            <button
              key={d}
              type="button"
              aria-label={`${camo.label}: ${d > 0 ? "add" : "take back"} ${Math.abs(d)}`}
              disabled={d < 0 && count === 0}
              onClick={(e) => step(e.currentTarget.closest(".camo-card")!, d)}
            >
              {d > 0 ? `+${d}` : "−1"}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function Ladder({
  weapon,
  mode,
  states,
  toggle,
  counterOf,
  add,
}: {
  weapon: Weapon;
  mode: Mode;
  states: States;
  toggle: Toggle;
  counterOf: CounterOf;
  add: Add;
}) {
  const done = { ...COMPLETIONIST[weapon.class], ...weapon.overrides };
  const cls = states.get(ref.classGold(weapon.class));
  const plat = states.get(ref.platinumGate);
  const shared = { states, toggle };
  const counting = { ...shared, mode, counterOf, add };
  return (
    <div className="ladder">
      <h3>Military, by weapon level</h3>
      <div className="military">
        {weapon.military.map((level, i) => (
          <Camo key={i} id={ref.military(weapon.id, i + 1)} label={`Level ${level}`} {...shared} />
        ))}
      </div>
      <h3>Special, {MODE_LABEL[mode]}</h3>
      <div className="steps">
        {weapon.special.map((s) => (
          <CountCard
            key={s.name}
            id={ref.special(weapon.id, s.name)}
            label={s.name}
            detail={s[mode]}
            {...counting}
          />
        ))}
      </div>
      <h3>Completionist, {MODE_LABEL[mode]}</h3>
      <div className="steps">
        <CountCard id={ref.gold(weapon.id)} label="Gold" detail={done.gold[mode]} {...counting} />
        <CountCard
          id={ref.platinum(weapon.id)}
          label="Platinum"
          detail={`${done.platinum[mode]}. Needs Gold on the class (${cls?.have}/${cls?.need}).`}
          {...counting}
        />
        <CountCard
          id={ref.harmonicBreak(weapon.id)}
          label="Harmonic Break"
          detail={`${done.harmonicBreak[mode]}. Needs ${plat?.need} Platinums (${plat?.have}).`}
          {...counting}
        />
      </div>
      <h3>Prestige</h3>
      <div className="steps">
        {PRESTIGE.map((p) => (
          <Camo
            key={p.id}
            id={ref.prestige(weapon.id, p.id)}
            label={p.name}
            detail={p.challenge}
            {...shared}
          />
        ))}
      </div>
    </div>
  );
}

export function CamoGrid({
  initial,
  readings,
  socketToken,
}: {
  initial: { done: string[]; counts: Counts };
  readings: PendingReading[];
  socketToken: string;
}) {
  const graph = useMemo(() => buildGraph(), []);
  const [done, setDone] = useState(() => new Set(initial.done));
  const [counts, setCounts] = useState(initial.counts);
  const [open, setOpen] = useState<string | null>(null);
  const [mode, setMode] = useState<Mode>("mp");
  const [error, setError] = useState<string | null>(null);
  // Taps are sent one after another, so the server sees them in the order they were made.
  const queue = useRef(Promise.resolve());
  const pending = useRef(0);

  useEffect(() => {
    const saved = localStorage.getItem("ql-camo-mode");
    if (saved === "mp" || saved === "dmz" || saved === "wz") setMode(saved);
  }, []);
  const pickMode = (m: Mode) => {
    setMode(m);
    localStorage.setItem("ql-camo-mode", m);
  };

  const reload = useCallback(async () => {
    try {
      const res = await fetch("/api/camos");
      if (!res.ok) throw new Error(String(res.status));
      const body = (await res.json()) as { done: string[]; counts: Counts };
      // A tap still on its way would be lost; its own reload follows.
      if (!pending.current) {
        setDone(new Set(body.done));
        setCounts(body.counts);
      }
    } catch {
      setError("Could not refresh your camos. Check your connection.");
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

  const send = (body: object) => {
    pending.current++;
    queue.current = queue.current.then(async () => {
      try {
        const res = await fetch("/api/camos", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        });
        if (!res.ok) throw new Error(String(res.status));
      } catch {
        setError("That change was not saved. Check your connection and try again.");
      }
      if (--pending.current === 0) await reload();
    });
  };

  // What the screen shows before the server answers.
  const show = (id: string, value: boolean) =>
    setDone((now) => {
      const next = new Set(now);
      for (const r of affected(graph, id, value)) {
        if (value) next.add(r);
        else next.delete(r);
      }
      return next;
    });

  const toggle: Toggle = (id, value) => {
    setError(null);
    show(id, value);
    send({ ref: id, done: value });
  };

  const nodes = useMemo(() => new Map(graph.nodes.map((n) => [n.ref, n])), [graph]);
  const counterOf: CounterOf = (id, m) => {
    const target = countTarget(nodes.get(id), m);
    // A single-match feat counts to one: tapping the camo is enough.
    return target && target > 1 ? { count: counts[id]?.[m] ?? 0, target } : undefined;
  };

  const add: Add = (id, m, delta) => {
    const counter = counterOf(id, m);
    if (!counter || (delta < 0 && counter.count === 0)) return;
    setError(null);
    setCounts((now) => ({
      ...now,
      [id]: { ...now[id], [m]: bump(now[id]?.[m] ?? 0, delta, counter.target) },
    }));
    if (delta > 0 && counter.count + delta >= counter.target) show(id, true);
    send({ ref: id, mode: m, delta });
  };

  // Page-wide keys: j and k move between weapons, m, d and w pick the mode, Escape closes.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const names = [...document.querySelectorAll<HTMLButtonElement>(".weapon-name")];
      const openAt = names.findIndex((n) => n.getAttribute("aria-expanded") === "true");
      const focused = names.indexOf(document.activeElement as HTMLButtonElement);
      const at = focused >= 0 ? focused : openAt;
      const picked = ({ m: "mp", d: "dmz", w: "wz" } as const)[e.key as "m" | "d" | "w"];
      if (e.key === "j" || e.key === "k") {
        const next = e.key === "j" ? at + 1 : Math.max(0, at - 1);
        names[Math.min(next, names.length - 1)]?.focus();
      } else if (picked) {
        pickMode(picked);
      } else if (e.key === "Escape" && openAt >= 0) {
        names[openAt]!.focus();
        setOpen(null);
      } else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const states = useMemo(() => evaluate(graph, done), [graph, done]);
  const count = (refs: string[]) => refs.filter((r) => done.has(r)).length;
  const plat = states.get(ref.platinumGate);
  const hb = states.get(ref.harmonicGate);
  const golds = count(WEAPONS.map((w) => ref.gold(w.id)));

  return (
    <>
      <Readings initial={readings} socketToken={socketToken} done={done} counts={counts} />
      <p className="summary">
        Gold {golds}/{WEAPONS.length}. Platinum {plat?.have}/{GATES.harmonicBreak.count}. Harmonic
        Break {hb?.have}/{GATES.endgame.count}. Divergence{" "}
        {states.get(ref.divergence)?.state === "done" ? "unlocked" : "locked"}.
      </p>
      <div className="camo-bar">
        <div className="filters" role="group" aria-label="Game mode for challenge text">
          {(Object.keys(MODE_LABEL) as Mode[]).map((m) => (
            <button
              key={m}
              type="button"
              className="chip"
              aria-pressed={mode === m}
              onClick={() => pickMode(m)}
            >
              {MODE_LABEL[m]}
            </button>
          ))}
        </div>
        <p className="camo-key" aria-hidden="true">
          <span>
            <Mark state="done" /> done
          </span>
          <span>
            <Mark state="open" /> open
          </span>
          <span>
            <Mark state="locked" /> locked
          </span>
        </p>
      </div>
      <p className="help">
        Tap a camo to mark it done; what comes before it on that weapon is filled in too. Tap a
        weapon for its challenges and counters.
      </p>
      <p className="help keys">
        Keys: <kbd>j</kbd> <kbd>k</kbd> weapon, <kbd>Enter</kbd> open, <kbd>Tab</kbd> camo,{" "}
        <kbd>1</kbd> <kbd>5</kbd> <kbd>0</kbd> add 1, 5, 10, <kbd>-</kbd> take 1 back, <kbd>m</kbd>{" "}
        <kbd>d</kbd> <kbd>w</kbd> mode, <kbd>Esc</kbd> close.
      </p>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <div className="camo-list">
        <table className="matrix">
          <thead>
            <tr>
              <th scope="col">Weapon</th>
              <th scope="col" title="Military camos">
                Mil
              </th>
              <th scope="col" title="Special camos">
                Spec
              </th>
              <th scope="col">Gold</th>
              <th scope="col" title="Platinum">
                Plat
              </th>
              <th scope="col" title="Harmonic Break">
                HB
              </th>
            </tr>
          </thead>
          {(Object.keys(CLASSES) as ClassId[]).map((c) => {
            const weapons = WEAPONS.filter((w) => w.class === c);
            const gate = states.get(ref.classGold(c));
            return (
              <tbody key={c}>
                <tr className="class-row">
                  <th scope="colgroup" colSpan={6}>
                    {CLASSES[c]}
                    <span className={gate?.state === "done" ? "reached" : undefined}>
                      Gold {gate?.have}/{gate?.need}
                    </span>
                  </th>
                </tr>
                {weapons.map((w) => {
                  const mil = count(w.military.map((_, i) => ref.military(w.id, i + 1)));
                  const spec = count(w.special.map((s) => ref.special(w.id, s.name)));
                  const isOpen = open === w.id;
                  const cell = (id: string, label: string) => (
                    <td>
                      <Camo
                        compact
                        id={id}
                        label={`${w.name} ${label}`}
                        states={states}
                        toggle={toggle}
                      />
                    </td>
                  );
                  return (
                    <Fragment key={w.id}>
                      <tr className={isOpen ? "weapon open" : "weapon"}>
                        <th scope="row">
                          <button
                            type="button"
                            className="weapon-name"
                            aria-expanded={isOpen}
                            onClick={() => setOpen(isOpen ? null : w.id)}
                          >
                            {w.name}
                          </button>
                        </th>
                        <td className={mil === 8 ? "full" : undefined}>{mil}/8</td>
                        <td className={spec === 3 ? "full" : undefined}>{spec}/3</td>
                        {cell(ref.gold(w.id), "Gold")}
                        {cell(ref.platinum(w.id), "Platinum")}
                        {cell(ref.harmonicBreak(w.id), "Harmonic Break")}
                      </tr>
                      {isOpen && (
                        <tr className="ladder-row">
                          <td colSpan={6}>
                            <Ladder
                              weapon={w}
                              mode={mode}
                              states={states}
                              toggle={toggle}
                              counterOf={counterOf}
                              add={add}
                            />
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
            );
          })}
        </table>
      </div>
      <h2>Mastery</h2>
      <p className="help">
        Opens once {GATES.endgame.count} weapons have Harmonic Break ({hb?.have} so far).
      </p>
      <div className="steps mastery">
        {MASTERY.map((m) => (
          <CountCard
            key={m.id}
            id={ref.mastery(m.id)}
            label={m.name}
            detail={`${MODE_LABEL[m.mode]}: ${m.challenge}`}
            states={states}
            toggle={toggle}
            mode={m.mode}
            counterOf={counterOf}
            add={add}
          />
        ))}
      </div>
    </>
  );
}
