import { describe, expect, it } from "vitest";
import type { Digest } from "@questline/planner/autonomy";
import { DEFAULT_NOTIFY, type DueNotice } from "@questline/planner/notify";
import { digestTick, type DigestDeps, type DigestState } from "./digest";

const setup = (digest: Digest) => {
  const asked: [Date, Date][] = [];
  const recorded = new Set<string>();
  const sent: DueNotice[] = [];
  const deps: DigestDeps = {
    zone: async () => "Europe/Paris",
    digest: async (from, to) => {
      asked.push([from, to]);
      return digest;
    },
    record: async (n) => !recorded.has(n.blockId) && Boolean(recorded.add(n.blockId)),
    settings: async () => DEFAULT_NOTIFY,
    send: async (_s, n) => void sent.push(n),
  };
  const state: DigestState = { doneFor: null };
  return { deps, state, asked, sent };
};

const some: Digest = {
  total: 4,
  byArea: [
    { area: "planner", label: "Planner", count: 3 },
    { area: "game:atmons", label: "All the Mons", count: 1 },
  ],
  waiting: 0,
};

describe("the AI's daily digest", () => {
  it("waits for 08:00 in the owner's zone, covers the 24 hours before, and sends once a day", async () => {
    const { deps, state, asked, sent } = setup(some);
    // 06:30 UTC is 07:30 in Paris: not yet.
    expect(await digestTick(deps, state, new Date("2026-12-12T06:30:00Z"))).toBeNull();
    const n = await digestTick(deps, state, new Date("2026-12-12T07:05:00Z"));
    expect(n).toMatchObject({
      blockId: "digest:2026-12-12",
      kind: "digest",
      title: "The AI made 4 changes on its own",
      body: "Planner 3 · All the Mons 1. Undo any of them on Quests.",
    });
    expect(asked[0]).toEqual([new Date("2026-12-11T07:00:00Z"), new Date("2026-12-12T07:00:00Z")]);
    expect(await digestTick(deps, state, new Date("2026-12-12T18:00:00Z"))).toBeNull();
    expect(sent).toHaveLength(1);
    // A restart the same day finds the notice recorded and sends nothing.
    expect(await digestTick(deps, { doneFor: null }, new Date("2026-12-12T09:00:00Z"))).toBeNull();
    expect(sent).toHaveLength(1);
  });

  it("sends nothing on a quiet day", async () => {
    const { deps, state, sent } = setup({ total: 0, byArea: [], waiting: 3 });
    expect(await digestTick(deps, state, new Date("2026-12-12T08:00:00Z"))).toBeNull();
    expect(state.doneFor).toBe("2026-12-12");
    expect(sent).toHaveLength(0);
  });
});
