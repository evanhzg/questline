import { describe, expect, it } from "vitest";
import { TAILOR_PROPOSAL, type TailorOps } from "@questline/minecraft";
import { holding } from "./walkthrough";
import { changedOps, tailorChangeInput } from "./tailor";

const ops: TailorOps = {
  kind: TAILOR_PROPOSAL,
  packId: "pk",
  changes: [
    { op: "skip", step: "a", reason: "Not needed here." },
    {
      op: "add",
      key: "farm",
      after: "a",
      title: "Farm",
      do: ["Build it."],
      bring: [],
      reason: "Saves time.",
    },
  ],
  rejected: [],
};

describe("undoing the AI's changes (5.10)", () => {
  it("undoes any change, once", () => {
    const once = changedOps(ops, { index: 0, action: "undo" })!;
    expect(once.undone).toEqual([0]);
    expect(changedOps(once, { index: 0, action: "undo" })!.undone).toEqual([0]);
    expect(changedOps(once, { index: 1, action: "undo" })!.undone).toEqual([0, 1]);
  });

  it("marks only an added step done, and only a change that exists", () => {
    expect(changedOps(ops, { index: 1, action: "finish" })!.finished).toEqual([1]);
    expect(changedOps(ops, { index: 0, action: "finish" })).toBeNull();
    expect(changedOps(ops, { index: 5, action: "undo" })).toBeNull();
  });

  it("takes a proposal, an index and an action, nothing else", () => {
    expect(tailorChangeInput.safeParse({ proposal: "p", index: 0, action: "undo" }).success).toBe(
      true,
    );
    expect(tailorChangeInput.safeParse({ proposal: "p", index: -1, action: "undo" }).success).toBe(
      false,
    );
    expect(tailorChangeInput.safeParse({ proposal: "p", index: 0, action: "apply" }).success).toBe(
      false,
    );
    expect(
      tailorChangeInput.safeParse({ proposal: "p", index: 0, action: "undo", extra: 1 }).success,
    ).toBe(false);
  });
});

describe("what you hold, in words", () => {
  it("says how many, and how many to go", () => {
    expect(holding(16, 20)).toBe("you have 20");
    expect(holding(16, 9)).toBe("you have 9, 7 to go");
    expect(holding(16, 0)).toBe("you have none");
    expect(holding(16, null)).toBe("");
  });
});
