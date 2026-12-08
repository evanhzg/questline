export type MarkKind = "todo" | "doing" | "done" | "dashed" | "paused" | "blocked" | "locked";

const box = { x: 3, y: 3, width: 14, height: 14, strokeWidth: 1.6 };

/** The square marks used by quests, camos and the roadmap, so a state reads the same everywhere. */
export function Mark({ kind }: { kind: MarkKind }) {
  return (
    <svg className="mark" viewBox="0 0 20 20" fill="none" aria-hidden="true">
      {kind === "todo" && <rect {...box} style={{ stroke: "var(--faint)" }} />}
      {kind === "doing" && (
        <>
          <rect {...box} style={{ stroke: "var(--green)" }} />
          <path d="M6 6 H10 V14 H6 Z" style={{ fill: "var(--green)" }} />
        </>
      )}
      {kind === "done" && (
        <>
          <rect x="2" y="2" width="16" height="16" style={{ fill: "var(--green)" }} />
          <path
            d="M5.8 10.2 L8.6 13 L14.2 7.2"
            style={{ stroke: "var(--on-green)" }}
            strokeWidth="2"
          />
        </>
      )}
      {kind === "dashed" && (
        <rect {...box} style={{ stroke: "var(--faint)" }} strokeDasharray="3 2.6" />
      )}
      {kind === "paused" && (
        <>
          <rect {...box} style={{ stroke: "var(--faint)" }} />
          <path d="M8.2 7 V13 M11.8 7 V13" style={{ stroke: "var(--faint)" }} strokeWidth="1.6" />
        </>
      )}
      {kind === "blocked" && (
        <>
          <rect {...box} style={{ stroke: "var(--terra)" }} />
          <path d="M6 14 L14 6" style={{ stroke: "var(--terra)" }} strokeWidth="1.8" />
        </>
      )}
      {kind === "locked" && (
        <rect x="8" y="8" width="4" height="4" style={{ fill: "var(--faint)" }} />
      )}
    </svg>
  );
}
