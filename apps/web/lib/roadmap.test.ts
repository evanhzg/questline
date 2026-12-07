import { describe, expect, it } from "vitest";
import { currentPhase, doneCount, gateOf, roadmap, steps, totals, type Roadmap } from "./roadmap";

const STATUSES = ["done", "doing", "waiting", "standby", "planned"];

describe("roadmap data", () => {
  it("has the shape the progress page draws", () => {
    expect(roadmap.phases.length).toBeGreaterThan(0);
    const ids = new Set<string>();
    for (const p of roadmap.phases) {
      expect(p.id).toMatch(/^p\d+$/);
      expect(steps(p).length).toBeGreaterThan(0);
      for (const i of p.items) {
        if (i.kind === "step") {
          expect(STATUSES).toContain(i.status);
          expect(ids.has(i.id)).toBe(false);
          ids.add(i.id);
        } else {
          expect(i.kind).toBe("line");
          expect(["minor", "major"]).toContain(i.level);
          expect(["reached", "pending"]).toContain(i.state);
        }
      }
    }
  });
});

const phase = (id: string, statuses: string[], gate = false) => ({
  id,
  name: id.toUpperCase(),
  weeks: "",
  blurb: "",
  items: [
    ...statuses.map((status, n) => ({
      kind: "step" as const,
      id: `${id}.${n}`,
      title: "",
      status: status as "done",
      note: "",
    })),
    ...(gate
      ? [
          {
            kind: "line" as const,
            level: "major" as const,
            label: "gate",
            state: "pending" as const,
          },
        ]
      : []),
  ],
});

describe("current phase", () => {
  it("is the phase with work under way", () => {
    const r: Roadmap = {
      updated: "",
      phases: [phase("p0", ["done"]), phase("p1", ["done", "doing"]), phase("p2", ["planned"])],
    };
    expect(currentPhase(r)).toEqual({ phase: r.phases[1], started: true });
  });

  it("is the next unfinished phase between phases", () => {
    const r: Roadmap = {
      updated: "",
      phases: [phase("p0", ["done", "done"]), phase("p1", ["planned"]), phase("p2", ["planned"])],
    };
    expect(currentPhase(r)).toEqual({ phase: r.phases[1], started: false });
  });

  it("stays on a phase with work left besides its steps on standby", () => {
    const r: Roadmap = {
      updated: "",
      phases: [phase("p1", ["done", "planned", "standby"]), phase("p2", ["planned"])],
    };
    expect(currentPhase(r)).toEqual({ phase: r.phases[0], started: true });
  });

  it("moves on from a phase with only standby steps left", () => {
    const r: Roadmap = {
      updated: "",
      phases: [phase("p1", ["done", "standby"]), phase("p2", ["planned"])],
    };
    expect(currentPhase(r)).toEqual({ phase: r.phases[1], started: false });
  });

  it("is none once everything is done", () => {
    expect(currentPhase({ updated: "", phases: [phase("p0", ["done"])] })).toBeNull();
  });
});

describe("counts", () => {
  it("counts steps and finds the gate", () => {
    const p0 = phase("p0", ["done", "waiting"], true);
    const p1 = phase("p1", ["planned"]);
    expect(doneCount(p0)).toBe(1);
    expect(totals({ updated: "", phases: [p0, p1] })).toEqual({ done: 1, total: 3 });
    expect(gateOf(p0)?.label).toBe("gate");
    expect(gateOf(p1)).toBeUndefined();
  });
});
