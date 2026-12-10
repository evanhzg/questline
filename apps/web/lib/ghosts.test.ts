import { describe, expect, it } from "vitest";
import { buildsNear, ghostDeliveryInput, ghostRequestInput } from "./ghosts";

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

describe("a ghost asked for on the website (5.16)", () => {
  it("takes a build key and nothing else", () => {
    expect(ghostRequestInput.safeParse({ build: "ore-smelter" }).success).toBe(true);
    expect(ghostRequestInput.safeParse({ build: "Ore Smelter" }).success).toBe(false);
    expect(ghostRequestInput.safeParse({ build: "a".repeat(61) }).success).toBe(false);
    expect(ghostRequestInput.safeParse({ build: "x", player: "y" }).success).toBe(false);
  });

  it("lets a server ask for up to 200 player UUIDs", () => {
    const id = "123e4567-e89b-12d3-a456-426614174000";
    expect(ghostDeliveryInput.safeParse({ players: [id] }).success).toBe(true);
    expect(ghostDeliveryInput.safeParse({ players: [] }).success).toBe(false);
    expect(ghostDeliveryInput.safeParse({ players: ["steve"] }).success).toBe(false);
    expect(ghostDeliveryInput.safeParse({ players: Array(201).fill(id) }).success).toBe(false);
  });
});
