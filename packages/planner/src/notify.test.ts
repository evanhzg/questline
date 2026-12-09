import { describe, expect, it } from "vitest";
import {
  checkNotify,
  dueNotices,
  readNotify,
  DEFAULT_NOTIFY,
  NotifyError,
  type NoticeBlock,
} from "./notify";

const at = (hm: string) => new Date(`2026-12-10T${hm}:00Z`);
const block = (over: Partial<NoticeBlock> = {}): NoticeBlock => ({
  id: "b1",
  startsAt: at("19:00"),
  endsAt: at("20:00"),
  status: "PLANNED",
  title: "Gold SMG",
  goal: "12 longshots left",
  ...over,
});
const none = new Set<string>();

describe("dueNotices", () => {
  it("sends the heads-up in the lead window", () => {
    const d = dueNotices([block()], at("18:56"), DEFAULT_NOTIFY, "UTC", none);
    expect(d.map((n) => n.kind)).toEqual(["lead"]);
    expect(d[0]!.title).toBe("Gold SMG at 19:00");
  });
  it("is quiet before the lead window", () => {
    expect(dueNotices([block()], at("18:50"), DEFAULT_NOTIFY, "UTC", none)).toEqual([]);
  });
  it("sends the start with the goal, and no stale heads-up", () => {
    const d = dueNotices([block()], at("19:01"), DEFAULT_NOTIFY, "UTC", none);
    expect(d.map((n) => n.kind)).toEqual(["start"]);
    expect(d[0]!.body).toBe("Goal: 12 longshots left");
  });
  it("never repeats what was sent", () => {
    expect(
      dueNotices([block()], at("19:01"), DEFAULT_NOTIFY, "UTC", new Set(["b1|start"])),
    ).toEqual([]);
  });
  it("lead 0 means start only", () => {
    expect(
      dueNotices([block()], at("18:58"), { ...DEFAULT_NOTIFY, leadMin: 0 }, "UTC", none),
    ).toEqual([]);
  });
  it("asks for the check-in once the block ends, for an hour, unless answered", () => {
    const d = dueNotices(
      [block({ checkIn: "How many longshots?" })],
      at("20:05"),
      DEFAULT_NOTIFY,
      "UTC",
      none,
    );
    expect(d.map((n) => [n.kind, n.title, n.body])).toEqual([
      ["end", "How did Gold SMG go?", "How many longshots?"],
    ]);
    expect(dueNotices([block()], at("20:05"), DEFAULT_NOTIFY, "UTC", new Set(["b1|end"]))).toEqual(
      [],
    );
    expect(
      dueNotices([block({ checkedAt: at("20:02") })], at("20:05"), DEFAULT_NOTIFY, "UTC", none),
    ).toEqual([]);
    expect(dueNotices([block()], at("21:30"), DEFAULT_NOTIFY, "UTC", none)).toEqual([]);
  });
  it("skips blocks that are done or have no task", () => {
    expect(
      dueNotices([block({ status: "DONE" })], at("19:10"), DEFAULT_NOTIFY, "UTC", none),
    ).toEqual([]);
    expect(dueNotices([block({ title: null })], at("19:10"), DEFAULT_NOTIFY, "UTC", none)).toEqual(
      [],
    );
  });
  it("reads times in the account's zone", () => {
    const d = dueNotices([block()], at("18:56"), DEFAULT_NOTIFY, "Europe/Paris", none);
    expect(d[0]!.title).toBe("Gold SMG at 20:00");
  });
});

describe("settings", () => {
  it("reads defaults and keeps good fields", () => {
    expect(readNotify({})).toEqual(DEFAULT_NOTIFY);
    expect(readNotify({ leadMin: 10, inApp: "x" })).toEqual({ ...DEFAULT_NOTIFY, leadMin: 10 });
  });
  it("checks the ntfy topic and server", () => {
    expect(() =>
      checkNotify({ ...DEFAULT_NOTIFY, ntfy: { server: "https://ntfy.sh", topic: "a b" } }),
    ).toThrow(NotifyError);
    expect(() =>
      checkNotify({ ...DEFAULT_NOTIFY, ntfy: { server: "ftp://x", topic: "ok" } }),
    ).toThrow(NotifyError);
    expect(
      checkNotify({ ...DEFAULT_NOTIFY, ntfy: { server: "https://ntfy.sh/", topic: "ok_1" } }).ntfy,
    ).toEqual({ server: "https://ntfy.sh", topic: "ok_1" });
  });
  it("limits the lead", () => {
    expect(() => checkNotify({ ...DEFAULT_NOTIFY, leadMin: 30 })).toThrow(NotifyError);
  });
});
