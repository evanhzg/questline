"use client";

// The camo matrix: one row per weapon, grouped by class, and a weapon's full ladder under its row.
// The state is the set of camos the player has; gates and what is open follow from the pack's rules.
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  affected,
  buildGraph,
  CLASSES,
  COMPLETIONIST,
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
import { openSocket } from "@/lib/socket";

const MODE_LABEL: Record<Mode, string> = { mp: "Multiplayer", dmz: "DMZ", wz: "Warzone" };
const STATE_LABEL = { done: "done", open: "open", locked: "locked" } as const;

type States = Map<string, NodeState>;
type Toggle = (r: string, done: boolean) => void;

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

function Ladder({
  weapon,
  mode,
  states,
  toggle,
}: {
  weapon: Weapon;
  mode: Mode;
  states: States;
  toggle: Toggle;
}) {
  const done = { ...COMPLETIONIST[weapon.class], ...weapon.overrides };
  const cls = states.get(ref.classGold(weapon.class));
  const plat = states.get(ref.platinumGate);
  const shared = { states, toggle };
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
          <Camo
            key={s.name}
            id={ref.special(weapon.id, s.name)}
            label={s.name}
            detail={s[mode]}
            {...shared}
          />
        ))}
      </div>
      <h3>Completionist, {MODE_LABEL[mode]}</h3>
      <div className="steps">
        <Camo id={ref.gold(weapon.id)} label="Gold" detail={done.gold[mode]} {...shared} />
        <Camo
          id={ref.platinum(weapon.id)}
          label="Platinum"
          detail={`${done.platinum[mode]}. Needs Gold on the class (${cls?.have}/${cls?.need}).`}
          {...shared}
        />
        <Camo
          id={ref.harmonicBreak(weapon.id)}
          label="Harmonic Break"
          detail={`${done.harmonicBreak[mode]}. Needs ${plat?.need} Platinums (${plat?.have}).`}
          {...shared}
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

export function CamoGrid({ initial, socketToken }: { initial: string[]; socketToken: string }) {
  const graph = useMemo(() => buildGraph(), []);
  const [done, setDone] = useState(() => new Set(initial));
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
      const body = (await res.json()) as { done: string[] };
      // A tap still on its way would be lost; its own reload follows.
      if (!pending.current) setDone(new Set(body.done));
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

  const toggle: Toggle = (id, value) => {
    setError(null);
    setDone((now) => {
      const next = new Set(now);
      for (const r of affected(graph, id, value)) {
        if (value) next.add(r);
        else next.delete(r);
      }
      return next;
    });
    pending.current++;
    queue.current = queue.current.then(async () => {
      try {
        const res = await fetch("/api/camos", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ ref: id, done: value }),
        });
        if (!res.ok) throw new Error(String(res.status));
      } catch {
        setError("That change was not saved. Check your connection and try again.");
      }
      if (--pending.current === 0) await reload();
    });
  };

  const states = useMemo(() => evaluate(graph, done), [graph, done]);
  const count = (refs: string[]) => refs.filter((r) => done.has(r)).length;
  const plat = states.get(ref.platinumGate);
  const hb = states.get(ref.harmonicGate);
  const golds = count(WEAPONS.map((w) => ref.gold(w.id)));

  return (
    <>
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
        weapon for its challenges.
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
                            <Ladder weapon={w} mode={mode} states={states} toggle={toggle} />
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
          <Camo
            key={m.id}
            id={ref.mastery(m.id)}
            label={m.name}
            detail={`${MODE_LABEL[m.mode]}: ${m.challenge}`}
            states={states}
            toggle={toggle}
          />
        ))}
      </div>
    </>
  );
}
