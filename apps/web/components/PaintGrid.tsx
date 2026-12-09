"use client";

// A grid of half-hour cells you paint with a brush: press and drag to paint, and a drag that starts on
// a cell already in the brush's kind erases instead (owner's choice: paint the template). Keys: arrows
// move, Space or Enter paints the cell, Shift with an arrow paints as it moves.
import { Fragment, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import type { Cells, Kind } from "@questline/planner/availability";

export type Brush = Kind | "erase";

export interface GridLayout {
  rows: number;
  cols: number;
  /** The lane (day) and slot a grid cell shows. */
  at: (row: number, col: number) => [lane: number, slot: number];
  rowLabel: (row: number) => string | null;
  /** A hairline above this row, to mark the hours. */
  markTop: (row: number) => boolean;
  cellLabel: (row: number, col: number) => string;
  colLabel?: (col: number) => string;
  colToday?: (col: number) => boolean;
  footer?: (col: number) => string;
  /** Lanes run across (a day as rows of hours) rather than down. */
  across?: boolean;
}

type Update = (lanes: Cells[]) => Cells[];

const KIND_NAME = { work: "work", busy: "unavailable" } as const;

export function PaintGrid({
  label,
  lanes,
  layout,
  brush,
  onPaint,
}: {
  label: string;
  lanes: Cells[];
  layout: GridLayout;
  brush: Brush;
  onPaint: (update: Update) => void;
}) {
  const root = useRef<HTMLDivElement>(null);
  const drag = useRef<{ value: Kind | null; at: [number, number] } | null>(null);
  const [focus, setFocus] = useState<[number, number]>([0, 0]);

  const valueFor = (current: Kind | null): Kind | null =>
    brush === "erase" || current === brush ? null : brush;

  const paint = (cells: [number, number][], value: Kind | null) =>
    onPaint((prev) => {
      const next = prev.map((lane) => [...lane]);
      for (const [r, c] of cells) {
        const [lane, slot] = layout.at(r, c);
        if (next[lane]) next[lane]![slot] = value;
      }
      return next;
    });

  const cellAt = (x: number, y: number): [number, number] | null => {
    const el = document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-r]");
    if (!el || !root.current?.contains(el)) return null;
    return [Number(el.dataset.r), Number(el.dataset.c)];
  };

  /** Every cell on the straight line between two, so a fast drag leaves no gaps. */
  const line = ([r0, c0]: [number, number], [r1, c1]: [number, number]) => {
    const steps = Math.max(Math.abs(r1 - r0), Math.abs(c1 - c0));
    const out: [number, number][] = [];
    for (let i = 1; i <= steps; i++) {
      out.push([
        Math.round(r0 + ((r1 - r0) * i) / steps),
        Math.round(c0 + ((c1 - c0) * i) / steps),
      ]);
    }
    return out;
  };

  const down = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    const at = cellAt(e.clientX, e.clientY);
    if (!at) return;
    e.preventDefault();
    const [lane, slot] = layout.at(...at);
    const value = valueFor(lanes[lane]?.[slot] ?? null);
    drag.current = { value, at };
    setFocus(at);
    root.current?.setPointerCapture(e.pointerId);
    paint([at], value);
  };

  const move = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d) return;
    const at = cellAt(e.clientX, e.clientY);
    if (!at || (at[0] === d.at[0] && at[1] === d.at[1])) return;
    paint(line(d.at, at), d.value);
    d.at = at;
  };

  const up = (e: PointerEvent<HTMLDivElement>) => {
    drag.current = null;
    if (root.current?.hasPointerCapture(e.pointerId))
      root.current.releasePointerCapture(e.pointerId);
  };

  const moveFocus = (r: number, c: number) => {
    const at: [number, number] = [
      Math.max(0, Math.min(layout.rows - 1, r)),
      Math.max(0, Math.min(layout.cols - 1, c)),
    ];
    setFocus(at);
    root.current?.querySelector<HTMLElement>(`[data-r="${at[0]}"][data-c="${at[1]}"]`)?.focus();
    return at;
  };

  const key = (e: KeyboardEvent<HTMLButtonElement>, r: number, c: number) => {
    const [lane, slot] = layout.at(r, c);
    if (e.key === " " || e.key === "Enter") {
      e.preventDefault();
      paint([[r, c]], valueFor(lanes[lane]?.[slot] ?? null));
      return;
    }
    const step: Record<string, [number, number]> = {
      ArrowUp: [-1, 0],
      ArrowDown: [1, 0],
      ArrowLeft: [0, -1],
      ArrowRight: [0, 1],
    };
    const d = step[e.key];
    if (!d) return;
    e.preventDefault();
    const at = moveFocus(r + d[0], c + d[1]);
    if (e.shiftKey) paint([at], brush === "erase" ? null : brush);
  };

  const cols = Array.from({ length: layout.cols }, (_, c) => c);
  return (
    <div
      ref={root}
      className={`paint${layout.across ? " across" : ""}`}
      style={{ ["--cols" as string]: layout.cols }}
      role="group"
      aria-label={label}
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={up}
      onPointerCancel={up}
    >
      {layout.colLabel && (
        <>
          <span />
          {cols.map((c) => (
            <span key={c} className={`colhead${layout.colToday?.(c) ? " today" : ""}`}>
              {layout.colLabel!(c)}
            </span>
          ))}
        </>
      )}
      {Array.from({ length: layout.rows }, (_, r) => (
        <Fragment key={r}>{row(r)}</Fragment>
      ))}
      {layout.footer && (
        <>
          <span />
          {cols.map((c) => (
            <span key={c} className="total">
              {layout.footer!(c)}
            </span>
          ))}
        </>
      )}
    </div>
  );

  function row(r: number) {
    const top = layout.markTop(r);
    return (
      <>
        <span className="time">{layout.rowLabel(r)}</span>
        {cols.map((c) => {
          const [lane, slot] = layout.at(r, c);
          const kind = lanes[lane]?.[slot] ?? null;
          return (
            <button
              key={c}
              type="button"
              data-r={r}
              data-c={c}
              className={`cell${kind ? ` slot-${kind}` : ""}${top ? " mark-top" : ""}`}
              tabIndex={focus[0] === r && focus[1] === c ? 0 : -1}
              aria-label={`${layout.cellLabel(r, c)}: ${kind ? KIND_NAME[kind] : "free"}`}
              onKeyDown={(e) => key(e, r, c)}
              onFocus={() => setFocus([r, c])}
            />
          );
        })}
      </>
    );
  }
}
