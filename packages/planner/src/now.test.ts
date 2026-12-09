import { describe, expect, it } from "vitest";
import { pickNow } from "./now";

const at = (hm: string) => new Date(`2026-12-10T${hm}:00Z`);
let n = 0;
const row = (from: string, to: string, over: Record<string, unknown> = {}) => ({
  id: `b${++n}`,
  taskId: "t1" as string | null,
  task: { title: "Gold SMG" } as { title: string } | null,
  kind: "MW4",
  goal: "12 longshots",
  successCriterion: null,
  checkIn: null,
  startsAt: at(from),
  endsAt: at(to),
  status: "PLANNED",
  checkedAt: null as Date | null,
  ...over,
});

describe("pickNow", () => {
  it("finds the block in progress and the next task block", () => {
    const rows = [row("18:00", "19:00"), row("19:00", "20:00"), row("20:30", "21:00")];
    const r = pickNow(rows, at("19:20"));
    expect(r.current?.blockId).toBe(rows[1]!.id);
    expect(r.next?.blockId).toBe(rows[2]!.id);
    expect(r.current?.lengthMin).toBe(60);
  });
  it("prefers a task block to work at the same time", () => {
    const work = row("09:00", "17:00", { taskId: null, task: null, kind: "Work" });
    const game = row("10:00", "11:00");
    expect(pickNow([work, game], at("10:30")).current?.blockId).toBe(game.id);
    expect(pickNow([work, game], at("12:00")).current?.blockId).toBe(work.id);
  });
  it("has no current block between blocks, and skips what is settled", () => {
    const rows = [row("19:00", "20:00", { status: "DONE" }), row("21:00", "22:00")];
    const r = pickNow(rows, at("20:30"));
    expect(r.current).toBeNull();
    expect(r.next?.blockId).toBe(rows[1]!.id);
  });
  it("does not offer work as next", () => {
    const rows = [row("21:00", "22:00", { taskId: null, task: null, kind: "Work" })];
    expect(pickNow(rows, at("20:00")).next).toBeNull();
  });
});
