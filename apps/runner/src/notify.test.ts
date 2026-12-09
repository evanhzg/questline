import { describe, expect, it, vi } from "vitest";
import { DEFAULT_NOTIFY, type NoticeBlock, type NotifySettings } from "@questline/planner/notify";
import { notifyTick, type NotifyDeps } from "./notify";

const at = (hm: string) => new Date(`2026-12-10T${hm}:00Z`);
const block: NoticeBlock = {
  id: "b1",
  startsAt: at("19:00"),
  endsAt: at("20:00"),
  status: "PLANNED",
  title: "Gold SMG",
  goal: "12 longshots",
};

function make(settings: Partial<NotifySettings> = {}, over: Partial<NotifyDeps> = {}) {
  const recorded = new Set<string>();
  const deps: NotifyDeps = {
    settings: async () => ({ ...DEFAULT_NOTIFY, ...settings }),
    zone: async () => "UTC",
    blocks: async () => [block],
    sent: async () => new Set(recorded),
    record: async (n) =>
      recorded.has(`${n.blockId}|${n.kind}`)
        ? false
        : (recorded.add(`${n.blockId}|${n.kind}`), true),
    subscriptions: async () => [{ endpoint: "e1", p256dh: "p", auth: "a" }],
    sendPush: vi.fn(async () => {}),
    sendNtfy: vi.fn(async () => {}),
    dropSubscription: vi.fn(async () => {}),
    ...over,
  };
  return deps;
}

describe("notifyTick", () => {
  it("sends once, however often it looks", async () => {
    const d = make();
    expect(await notifyTick(d, at("18:56"))).toHaveLength(1);
    expect(await notifyTick(d, at("18:57"))).toHaveLength(0);
    expect(d.sendPush).toHaveBeenCalledTimes(1);
  });
  it("sends to ntfy only when set, and not to push when off", async () => {
    const d = make({ push: false, ntfy: { server: "https://ntfy.sh", topic: "t" } });
    await notifyTick(d, at("19:00"));
    expect(d.sendPush).not.toHaveBeenCalled();
    expect(d.sendNtfy).toHaveBeenCalledTimes(1);
  });
  it("a failing channel does not stop the other", async () => {
    const d = make(
      { ntfy: { server: "https://ntfy.sh", topic: "t" } },
      {
        sendPush: async () => {
          throw new Error("down");
        },
      },
    );
    await notifyTick(d, at("19:00"));
    expect(d.sendNtfy).toHaveBeenCalledTimes(1);
  });
  it("drops a subscription the push service says is gone", async () => {
    const d = make(
      {},
      {
        sendPush: async () => {
          throw Object.assign(new Error("gone"), { statusCode: 410 });
        },
      },
    );
    await notifyTick(d, at("19:00"));
    expect(d.dropSubscription).toHaveBeenCalledWith("e1");
  });
  it("records the in-app notice even with every other channel off", async () => {
    const d = make({ push: false, inApp: true });
    expect(await notifyTick(d, at("19:00"))).toHaveLength(1);
  });
});
