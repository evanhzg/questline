import { describe, expect, it } from "vitest";
import type { SessionRecord } from "./evolution";
import {
  blockActualMinutes,
  buildRecalibration,
  isRecalibrationDue,
  measureStepPace,
  stepKindOf,
  type PaceBlock,
  type PaceTask,
} from "./recalibrate";

const now = new Date("2026-12-13T03:15:00Z"); // Sunday 04:15 in Europe/Paris
const daysAgo = (d: number, hourUtc = 18) => new Date(Date.UTC(2026, 11, 13 - d, hourUtc, 0, 0));

const doneTask = (
  id: string,
  title: string,
  estimateMin: number,
  gameKey: string | null = "gta6",
): PaceTask => ({
  id,
  title,
  gameKey,
  project: null,
  estimateMin,
  status: "DONE",
});

const doneBlock = (
  id: string,
  task: PaceTask,
  start: Date,
  plannedMin: number,
  doneMin: number | null = plannedMin,
): PaceBlock => ({
  id,
  taskId: task.id,
  startsAt: start,
  endsAt: new Date(start.getTime() + plannedMin * 60_000),
  status: "DONE",
  checkedAt: doneMin == null ? null : new Date(start.getTime() + (doneMin ?? plannedMin) * 60_000),
  doneMin,
  task,
});

describe("stepKindOf", () => {
  it("classifies drills, camos, builds, grinds, quests, chores, and fallback", () => {
    expect(stepKindOf({ title: "Smoke lineup drill" })).toBe("drill");
    expect(stepKindOf({ title: "Gold camo on SMG" })).toBe("camo");
    expect(stepKindOf({ title: "Build Mekanism ore setup" })).toBe("build");
    expect(stepKindOf({ title: "Collectibles sweep" })).toBe("grind");
    expect(stepKindOf({ title: "Finish Chapter 4 quest" })).toBe("quest");
    expect(stepKindOf({ title: "Fix feed parser" })).toBe("chore");
    expect(stepKindOf({ title: "Miscellaneous match" })).toBe("general");
  });
});

describe("measureStepPace & blockActualMinutes", () => {
  it("uses partly done blocks and PlaySession overlaps without double-counting", () => {
    const t1 = doneTask("t1", "Chapter 1 mission", 60, "gta6");
    const t2 = doneTask("t2", "Chapter 2 mission", 90, "gta6");
    const t3 = doneTask("t3", "Chapter 3 mission", 60, "gta6");
    // t1 had a partly-done block (35 min) and a second block (55 min) = 90 min for a 60 min estimate
    const b1a = doneBlock("b1a", t1, daysAgo(6), 60, 35);
    const b1b = doneBlock("b1b", t1, daysAgo(5), 60, 55);
    // t2 had no check-in doneMin, but a PlaySession of 120 min covered its 90 min block
    const b2 = doneBlock("b2", t2, daysAgo(4), 90, null);
    // t3 finished in 90 min
    const b3 = doneBlock("b3", t3, daysAgo(2), 60, 90);

    const sessions: SessionRecord[] = [
      {
        id: "s1",
        gameKey: "gta6",
        project: null,
        startedAt: daysAgo(4),
        endedAt: new Date(daysAgo(4).getTime() + 90 * 60_000),
        detectedBy: "manual",
      },
    ];

    expect(blockActualMinutes(b2, sessions, now)).toBe(90);

    const { byBucket, byArea } = measureStepPace({
      now,
      blocks: [b1a, b1b, b2, b3],
      sessions,
    });
    // Total actual = (35+55) + 90 + 90 = 270; Total est = 60 + 90 + 60 = 210; ratio = 1.286
    expect(byBucket.get("game:gta6:quest")?.samples).toBe(3);
    expect(byBucket.get("game:gta6:quest")?.ratio).toBeCloseTo(270 / 210, 2);
    expect(byArea.get("game:gta6")?.ratio).toBeCloseTo(270 / 210, 2);
  });
});

describe("buildRecalibration", () => {
  it("recalibrates open tasks by step kind, falls back to area, and protects partly-spent floors", () => {
    // 3 fast drills in cs2 (ratio 0.5) + 3 slower general tasks in cs2 (ratio 1.5)
    const d1 = doneTask("d1", "Aim drill 1", 60, "cs2");
    const d2 = doneTask("d2", "Smoke drill 2", 60, "cs2");
    const d3 = doneTask("d3", "Retake practice 3", 60, "cs2");
    const g1 = doneTask("g1", "FACEIT match 1", 60, "cs2");
    const g2 = doneTask("g2", "FACEIT match 2", 60, "cs2");
    const g3 = doneTask("g3", "FACEIT match 3", 60, "cs2");

    const blocks: PaceBlock[] = [
      doneBlock("bd1", d1, daysAgo(10), 60, 30),
      doneBlock("bd2", d2, daysAgo(8), 60, 30),
      doneBlock("bd3", d3, daysAgo(5), 60, 30),
      doneBlock("bg1", g1, daysAgo(9), 60, 90),
      doneBlock("bg2", g2, daysAgo(6), 60, 90),
      doneBlock("bg3", g3, daysAgo(3), 60, 90),
    ];

    // Open drill with 60 min estimate -> scaled by 0.5 -> 30 min
    const openDrill: PaceTask = {
      id: "open-drill",
      title: "Utility warmup drill",
      gameKey: "cs2",
      project: null,
      estimateMin: 60,
      status: "TODO",
    };
    // Open drill already partly done for 45 min -> floor keeps it >= 45 min (so 45 instead of 30)
    const openPartly: PaceTask = {
      id: "open-partly",
      title: "Aim drill marathon",
      gameKey: "cs2",
      project: null,
      estimateMin: 90,
      status: "DOING",
    };
    const partlyBlock = doneBlock("bp1", openPartly, daysAgo(1), 60, 50);

    // Open quest in another game (mw4) with no samples -> never touched
    const otherGame: PaceTask = {
      id: "other-game",
      title: "MW4 gold camo",
      gameKey: "mw4",
      project: null,
      estimateMin: 60,
      status: "TODO",
    };
    // Small shift (< 15% or < 10 min) -> skipped
    const tinyTask: PaceTask = {
      id: "tiny",
      title: "Quick drill",
      gameKey: "cs2",
      project: null,
      estimateMin: 20,
      status: "TODO",
    };

    const plan = buildRecalibration({
      now,
      blocks: [...blocks, partlyBlock],
      sessions: [],
      openTasks: [openDrill, openPartly, otherGame, tinyTask],
    });

    expect(plan.changes).toEqual([
      { op: "set_estimate", taskId: "open-drill", estimateMin: 30, before: 60 },
      { op: "set_estimate", taskId: "open-partly", estimateMin: 50, before: 90 },
    ]);
    expect(plan.reason).toContain("CS2 · drill 50%");
  });
});

describe("isRecalibrationDue", () => {
  it("runs on Sunday at or after 03:00 local, respects cooldown, and catches up if > 7 days", () => {
    // 2026-12-13 is Sunday. 01:30 UTC = 02:30 Paris -> too early
    expect(isRecalibrationDue(new Date("2026-12-13T01:30:00Z"), "Europe/Paris", null)).toBe(false);
    // 02:05 UTC = 03:05 Paris -> due
    expect(isRecalibrationDue(new Date("2026-12-13T02:05:00Z"), "Europe/Paris", null)).toBe(true);
    // Already ran 2 days ago -> cooldown blocks it
    expect(
      isRecalibrationDue(
        new Date("2026-12-13T02:05:00Z"),
        "Europe/Paris",
        new Date("2026-12-11T02:05:00Z"),
      ),
    ).toBe(false);
    // Monday (not Sunday), ran 3 days ago -> false
    expect(
      isRecalibrationDue(
        new Date("2026-12-14T03:05:00Z"),
        "Europe/Paris",
        new Date("2026-12-11T02:05:00Z"),
      ),
    ).toBe(false);
    // Monday, never ran? Wait: only Sunday unless missed after an earlier run (> 7 days)
    expect(isRecalibrationDue(new Date("2026-12-14T03:05:00Z"), "Europe/Paris", null)).toBe(false);
    // Monday, last ran 8 days ago -> catch up!
    expect(
      isRecalibrationDue(
        new Date("2026-12-14T03:05:00Z"),
        "Europe/Paris",
        new Date("2026-12-06T03:05:00Z"),
      ),
    ).toBe(true);
  });
});
