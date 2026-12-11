import { describe, expect, it } from "vitest";
import {
  computeFatigueTuning,
  detectAcceleration,
  detectDrift,
  detectEvolutionSignals,
  detectFatigue,
  detectPlateau,
  measurePaceByArea,
  type BlockRecord,
  type EvolutionInput,
  type OpenTaskRecord,
  type SessionRecord,
} from "./evolution";
import { DEFAULT_SETTINGS, checkSettings } from "./settings";

const now = new Date("2026-12-11T03:15:00Z");
const daysAgo = (d: number, hourUtc = 18) => new Date(Date.UTC(2026, 11, 11 - d, hourUtc, 0, 0));

const baseInput = (overrides: Partial<EvolutionInput> = {}): EvolutionInput => ({
  now,
  timezone: "Europe/Paris",
  settings: { ...DEFAULT_SETTINGS },
  metrics: [],
  sessions: [],
  blocks: [],
  openTasks: [],
  ...overrides,
});

const session = (
  id: string,
  start: Date,
  minutes: number,
  gameKey: string | null = "cs2",
  project: string | null = null,
): SessionRecord => ({
  id,
  gameKey,
  project,
  startedAt: start,
  endedAt: new Date(start.getTime() + minutes * 60_000),
  detectedBy: "manual",
});

const block = (
  id: string,
  start: Date,
  minutes: number,
  opts: {
    status?: string;
    doneMin?: number | null;
    checkedAt?: Date | null;
    task?: BlockRecord["task"];
  } = {},
): BlockRecord => ({
  id,
  taskId: opts.task?.id ?? `t-${id}`,
  kind: opts.task?.gameKey ?? "Task",
  startsAt: start,
  endsAt: new Date(start.getTime() + minutes * 60_000),
  status: opts.status ?? "DONE",
  checkedAt:
    opts.checkedAt === undefined ? new Date(start.getTime() + minutes * 60_000) : opts.checkedAt,
  doneMin: opts.doneMin === undefined ? minutes : opts.doneMin,
  task:
    opts.task === undefined
      ? {
          id: `t-${id}`,
          title: `Task ${id}`,
          gameKey: "cs2",
          project: null,
          estimateMin: minutes,
          priority: 1,
          dueAt: null,
          status: "DONE",
        }
      : opts.task,
});

describe("detectPlateau", () => {
  it("flags a flat two-week metric despite regular practice and cites evidence", () => {
    const signals = detectPlateau(
      baseInput({
        metrics: [
          { series: "cs2:adr", value: 76.0, at: daysAgo(13) },
          { series: "cs2:adr", value: 76.5, at: daysAgo(9) },
          { series: "cs2:adr", value: 75.8, at: daysAgo(5) },
          { series: "cs2:adr", value: 76.4, at: daysAgo(1) },
        ],
        sessions: [
          session("s1", daysAgo(11), 60, "cs2"),
          session("s2", daysAgo(7), 45, "cs2"),
          session("s3", daysAgo(2), 50, "cs2"),
        ],
      }),
    );

    expect(signals).toHaveLength(1);
    const s = signals[0]!;
    expect(s.signal).toBe("plateau");
    expect(s.subjectKey).toBe("plateau:cs2:adr");
    expect(s.evidence.windowDays).toBe(14);
    expect(s.evidence.summary).toContain("CS2 adr");
    expect(s.evidence.metrics.map((m) => m.label)).toEqual([
      "First week avg",
      "Second week avg",
      "Readings",
      "Practice",
    ]);
    expect(s.action.op).toBe("create_task");
    if (s.action.op === "create_task") {
      expect(s.action.task.gameKey).toBe("cs2");
      expect(s.action.task.estimateMin).toBe(30);
    }
  });

  it("ignores improving metrics, short spans, pace series, and unpracticed metrics", () => {
    const signals = detectPlateau(
      baseInput({
        metrics: [
          // Rising significantly -> not a plateau
          { series: "cs2:adr", value: 70, at: daysAgo(13) },
          { series: "cs2:adr", value: 72, at: daysAgo(9) },
          { series: "cs2:adr", value: 79, at: daysAgo(4) },
          { series: "cs2:adr", value: 84, at: daysAgo(1) },
          // Internal pace series -> ignored
          { series: "pace:cs2", value: 1.0, at: daysAgo(13) },
          { series: "pace:cs2", value: 1.0, at: daysAgo(9) },
          { series: "pace:cs2", value: 1.0, at: daysAgo(5) },
          { series: "pace:cs2", value: 1.0, at: daysAgo(1) },
          // Flat mw4 metric with no mw4 practice -> ignored
          { series: "mw4:kd", value: 1.2, at: daysAgo(13) },
          { series: "mw4:kd", value: 1.21, at: daysAgo(9) },
          { series: "mw4:kd", value: 1.19, at: daysAgo(5) },
          { series: "mw4:kd", value: 1.2, at: daysAgo(1) },
        ],
        sessions: [
          session("s1", daysAgo(11), 60, "cs2"),
          session("s2", daysAgo(7), 60, "cs2"),
          session("s3", daysAgo(2), 60, "cs2"),
        ],
      }),
    );

    expect(signals).toEqual([]);
  });
});

describe("detectAcceleration", () => {
  it("detects fast pace from check-ins and proposes pulling goals forward", () => {
    const mkDone = (id: string, day: number, est: number, actual: number) =>
      block(id, daysAgo(day), est, {
        doneMin: actual,
        task: {
          id: `done-${id}`,
          title: `Done ${id}`,
          gameKey: "gta6",
          project: null,
          estimateMin: est,
          priority: 1,
          dueAt: null,
          status: "DONE",
        },
      });

    const openTasks: OpenTaskRecord[] = [
      {
        id: "open-1",
        title: "Collectibles sweep",
        gameKey: "gta6",
        project: null,
        status: "TODO",
        estimateMin: 120,
        priority: 1,
        dueAt: new Date(now.getTime() + 10 * 86_400_000),
      },
      {
        id: "open-2",
        title: "Stunt jumps",
        gameKey: "gta6",
        project: null,
        status: "TODO",
        estimateMin: 60,
        priority: 0,
        dueAt: null,
      },
    ];

    const blocks = [mkDone("b1", 6, 60, 35), mkDone("b2", 4, 90, 50), mkDone("b3", 2, 60, 40)];

    const pace = measurePaceByArea(blocks, now);
    expect(pace.get("game:gta6")?.ratio).toBeCloseTo(125 / 210, 3);

    const signals = detectAcceleration(baseInput({ blocks, openTasks }));
    expect(signals).toHaveLength(1);
    const s = signals[0]!;
    expect(s.signal).toBe("acceleration");
    expect(s.subjectKey).toBe("acceleration:game:gta6");
    expect(s.evidence.summary).toContain("GTA 6");
    expect(s.action.op).toBe("pull_goals");
    if (s.action.op === "pull_goals") {
      expect(s.action.tasks).toHaveLength(2);
      const pulled = s.action.tasks[0]!;
      expect(pulled.taskId).toBe("open-1");
      expect(new Date(pulled.proposedDueAt!).getTime()).toBeLessThan(
        new Date(pulled.dueAt!).getTime(),
      );
      expect(pulled.proposedPriority).toBe(2);
    }
  });

  it("uses externally supplied paceByArea (from 7.3) when given", () => {
    const signals = detectAcceleration(
      baseInput({
        paceByArea: new Map([
          ["game:atmons", { ratio: 0.6, samples: 5, actualMin: 180, estimatedMin: 300 }],
        ]),
        openTasks: [
          {
            id: "t1",
            title: "Chapter 3",
            gameKey: "atmons",
            project: null,
            status: "TODO",
            estimateMin: 90,
            priority: 2,
            dueAt: new Date(now.getTime() + 8 * 86_400_000),
          },
        ],
      }),
    );

    expect(signals).toHaveLength(1);
    expect(signals[0]!.subjectKey).toBe("acceleration:game:atmons");
  });
});

describe("detectFatigue", () => {
  it("triggers when shorter sessions and skipped blocks appear together, and softens Tuning", () => {
    const priorSessions = [
      session("p1", daysAgo(18), 90, "atmons"),
      session("p2", daysAgo(14), 80, "atmons"),
      session("p3", daysAgo(10), 95, "atmons"),
    ];
    const recentSessions = [
      session("r1", daysAgo(5), 25, "atmons"),
      session("r2", daysAgo(3), 30, "atmons"),
      session("r3", daysAgo(1), 20, "atmons"),
    ];
    const blocks = [
      block("b1", daysAgo(5), 60, { status: "SKIPPED" }),
      block("b2", daysAgo(4), 60, { status: "SKIPPED" }),
      block("b3", daysAgo(3), 60, { status: "DONE" }),
      block("b4", daysAgo(2), 60, { status: "SKIPPED" }),
      block("b5", daysAgo(1), 60, { status: "DONE" }),
    ];

    const signals = detectFatigue(
      baseInput({
        sessions: [...priorSessions, ...recentSessions],
        blocks,
      }),
    );

    expect(signals).toHaveLength(1);
    const s = signals[0]!;
    expect(s.signal).toBe("fatigue");
    expect(s.evidence.metrics.length).toBeGreaterThanOrEqual(2);
    expect(s.action.op).toBe("tune_planner");
    if (s.action.op === "tune_planner") {
      expect(s.action.after.mode).toBe("spread");
      expect(s.action.after.breakAfterMin).toBe(60);
      expect(s.action.after.maxPerDayMin).toBe(270);
      const merged = checkSettings({ ...DEFAULT_SETTINGS, ...s.action.after });
      expect(merged.mode).toBe("spread");
    }
  });

  it("triggers on late-night play (local timezone) + skips, and stays quiet if already softened", () => {
    // 22:30 UTC in December is 23:30 in Europe/Paris -> late night!
    const lateSessions = [
      session("l1", daysAgo(4, 22), 90, "gta6"),
      session("l2", daysAgo(2, 23), 45, "gta6"),
      session("l3", daysAgo(1, 22), 60, "gta6"),
    ];
    const blocks = [
      block("b1", daysAgo(4), 60, { status: "SKIPPED" }),
      block("b2", daysAgo(3), 60, { status: "SKIPPED" }),
      block("b3", daysAgo(2), 60, { status: "SKIPPED" }),
      block("b4", daysAgo(1), 60, { status: "DONE" }),
    ];

    const first = detectFatigue(baseInput({ sessions: lateSessions, blocks }));
    expect(first).toHaveLength(1);
    expect(first[0]!.evidence.summary).toContain("late-night");

    const soft = checkSettings({
      ...DEFAULT_SETTINGS,
      ...computeFatigueTuning(DEFAULT_SETTINGS).after,
    });
    const second = detectFatigue(baseInput({ settings: soft, sessions: lateSessions, blocks }));
    expect(second).toEqual([]);
  });

  it("does not trigger on late-night play alone without skips or shorter sessions", () => {
    const signals = detectFatigue(
      baseInput({
        sessions: [
          session("l1", daysAgo(4, 23), 60, "gta6"),
          session("l2", daysAgo(2, 23), 60, "gta6"),
          session("l3", daysAgo(1, 23), 60, "gta6"),
        ],
        blocks: [
          block("b1", daysAgo(4), 60, { status: "DONE" }),
          block("b2", daysAgo(2), 60, { status: "DONE" }),
        ],
      }),
    );
    expect(signals).toEqual([]);
  });
});

describe("detectDrift", () => {
  it("asks whether goals changed when play time goes to an untracked game while quests wait", () => {
    const openTasks: OpenTaskRecord[] = [
      {
        id: "t1",
        title: "ATMons chapter 2",
        gameKey: "atmons",
        project: null,
        status: "TODO",
        estimateMin: 60,
        priority: 1,
        dueAt: null,
      },
    ];
    const sessions = [
      session("s1", daysAgo(5), 90, "cs2"),
      session("s2", daysAgo(2), 90, "cs2"),
      session("s3", daysAgo(3), 60, "atmons"),
    ];

    const signals = detectDrift(baseInput({ openTasks, sessions }));
    expect(signals).toHaveLength(1);
    const s = signals[0]!;
    expect(s.signal).toBe("drift");
    expect(s.subjectKey).toBe("drift:game:cs2");
    expect(s.reason).toContain("Did your goals change?");
    expect(s.action.op).toBe("drift_question");
    if (s.action.op === "drift_question") {
      expect(s.action.gameKey).toBe("cs2");
      expect(s.action.activityLabel).toBe("CS2");
    }
  });

  it("ignores hidden games and tracked games", () => {
    const openTasks: OpenTaskRecord[] = [
      {
        id: "t1",
        title: "ATMons chapter 2",
        gameKey: "atmons",
        project: null,
        status: "TODO",
        estimateMin: 60,
        priority: 1,
        dueAt: null,
      },
    ];
    const sessions = [
      session("s1", daysAgo(5), 90, "cs2"),
      session("s2", daysAgo(2), 90, "cs2"),
      session("s3", daysAgo(3), 90, "atmons"),
    ];

    expect(detectDrift(baseInput({ openTasks, sessions, hiddenGames: ["cs2"] }))).toEqual([]);
    expect(detectEvolutionSignals(baseInput({ openTasks: [], sessions }))).toEqual([]);
  });
});
