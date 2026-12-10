import { describe, expect, it } from "vitest";
import { buildsNear } from "./ghosts";

describe("builds near a walkthrough step (5.15)", () => {
  const chapter = { steps: ["a", "b", "c", "d", "e", "f"].map((id) => ({ id })) } as never;
  const builds = [
    { key: "furnace-row", title: "Furnace row", step: "c" },
    { key: "no-model", title: "No model", step: "b" },
    { key: "far-farm", title: "Far farm", step: "f" },
  ];
  const model = (k: string) => k !== "no-model";

  it("takes the step's own builds, else the nearest of the next three steps with a model", () => {
    expect(buildsNear(chapter, "c", builds, model)).toEqual([
      { key: "furnace-row", title: "Furnace row" },
    ]);
    expect(buildsNear(chapter, "a", builds, model)).toEqual([
      { key: "furnace-row", title: "Furnace row" },
    ]);
    // Four steps ahead is too far.
    expect(buildsNear(chapter, "b", [builds[2]!], model)).toEqual([]);
    expect(buildsNear(chapter, "e", builds, model)).toEqual([
      { key: "far-farm", title: "Far farm" },
    ]);
    expect(buildsNear(chapter, "zz", builds, model)).toEqual([]);
  });
});
