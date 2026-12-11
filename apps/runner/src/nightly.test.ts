import { describe, expect, it } from "vitest";
import type { PackSummary } from "@questline/planner/store";
import { nightly, type NightlyDeps, type NightlyState } from "./nightly";

const summary = (from: string): PackSummary => ({
  from,
  to: from,
  blocks: 0,
  taskBlocks: {},
  plannedMin: 0,
  created: 0,
  removed: 0,
  unplaced: [],
});

const setup = () => {
  const packed: Date[] = [];
  const deps: NightlyDeps = {
    zone: async () => "Europe/Paris",
    pack: async (now) => {
      packed.push(now);
      return summary("x");
    },
  };
  const state: NightlyState = { doneFor: null };
  return { deps, state, packed };
};

describe("nightly re-plan", () => {
  it("waits for 03:00 in the account's zone, then runs once that date", async () => {
    const { deps, state, packed } = setup();
    // 01:30 UTC is 02:30 in Paris: not yet.
    expect(await nightly(deps, state, new Date("2026-12-10T01:30:00Z"))).toBeNull();
    expect(packed).toHaveLength(0);
    // 02:05 UTC is 03:05 in Paris.
    expect(await nightly(deps, state, new Date("2026-12-10T02:05:00Z"))).not.toBeNull();
    expect(state.doneFor).toBe("2026-12-10");
    expect(await nightly(deps, state, new Date("2026-12-10T20:00:00Z"))).toBeNull();
    expect(packed).toHaveLength(1);
    // The next night.
    await nightly(deps, state, new Date("2026-12-11T02:05:00Z"));
    expect(packed).toHaveLength(2);
  });

  it("runs late when the runner was down at 03:00", async () => {
    const { deps, state, packed } = setup();
    await nightly(deps, state, new Date("2026-12-10T15:00:00Z"));
    expect(packed).toHaveLength(1);
  });

  it("tries again on the next look when packing fails", async () => {
    const { deps, state } = setup();
    let fail = true;
    deps.pack = async () => {
      if (fail) throw new Error("db down");
      return summary("x");
    };
    const at = new Date("2026-12-10T02:05:00Z");
    await expect(nightly(deps, state, at)).rejects.toThrow("db down");
    expect(state.doneFor).toBeNull();
    fail = false;
    expect(await nightly(deps, state, at)).not.toBeNull();
  });

  it("queues the goal pass for today when today has task blocks, once", async () => {
    const { deps, state } = setup();
    const queued: string[] = [];
    let blocks = 2;
    deps.pack = async () => ({ ...summary("2026-12-10"), taskBlocks: { "2026-12-10": blocks } });
    deps.goalsQueued = async (day) => queued.includes(day);
    deps.queueGoals = async (day) => {
      queued.push(day);
      return `run-${day}`;
    };
    const at = new Date("2026-12-10T02:05:00Z");
    await nightly(deps, state, at);
    expect(queued).toEqual(["2026-12-10"]);
    // A restart the same day re-plans, but the goal pass is not queued again.
    await nightly(deps, { doneFor: null }, at);
    expect(queued).toEqual(["2026-12-10"]);
    // A day with no task blocks gets no goal pass.
    blocks = 0;
    await nightly(deps, { doneFor: null }, new Date("2026-12-11T02:05:00Z"));
    expect(queued).toEqual(["2026-12-10"]);
  });

  it("scans for evolution signals once per date and keeps going if the scan errors", async () => {
    const { deps, state } = setup();
    const scanned: Date[] = [];
    deps.scanEvolution = async (at) => {
      scanned.push(at);
      return { detected: 1, created: 1, skippedCooldown: 0, proposalIds: ["p1"] };
    };
    const at = new Date("2026-12-10T02:05:00Z");
    await nightly(deps, state, at);
    expect(scanned).toEqual([at]);

    deps.scanEvolution = async () => {
      throw new Error("temporary failure");
    };
    const nextNight = new Date("2026-12-11T02:05:00Z");
    expect(await nightly(deps, state, nextNight)).not.toBeNull();
    expect(state.doneFor).toBe("2026-12-11");
  });

  it("runs weekly recalibration when configured and keeps going if it errors", async () => {
    const { deps, state } = setup();
    const ran: Date[] = [];
    deps.recalibrate = async (at) => {
      ran.push(at);
      return {
        paces: 2,
        proposed: 1,
        applied: 1,
        waiting: 0,
        refused: 0,
        appliedIds: ["p1"],
        waitingIds: [],
      };
    };
    const at = new Date("2026-12-13T02:05:00Z");
    await nightly(deps, state, at);
    expect(ran).toEqual([at]);

    deps.recalibrate = async () => {
      throw new Error("recalibration down");
    };
    const nextNight = new Date("2026-12-14T02:05:00Z");
    expect(await nightly(deps, state, nextNight)).not.toBeNull();
    expect(state.doneFor).toBe("2026-12-14");
  });
});
