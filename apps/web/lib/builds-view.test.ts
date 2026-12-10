import { describe, expect, it } from "vitest";
import { BUILD_KINDS } from "@questline/minecraft";
import { isBuildsProposal } from "./builds";
import { buildHref, buildMatches, KINDS, stepHref } from "./builds-view";

describe("builds page helpers", () => {
  it("names every kind the checker accepts, in the same order", () => {
    expect(KINDS).toEqual([...BUILD_KINDS]);
  });

  it("matches every word of a search in the title, summary, steps or parts", () => {
    const b = { title: "Ore line", summary: "Doubles ore.", steps: ["Run cable to it."] };
    expect(buildMatches(b, ["Enrichment Chamber"], "")).toBe(true);
    expect(buildMatches(b, ["Enrichment Chamber"], "enrichment cable")).toBe(true);
    expect(buildMatches(b, ["Enrichment Chamber"], "enrichment pipe")).toBe(false);
  });

  it("links to a walkthrough step and to a build", () => {
    expect(stepHref("2B9F7A1C0E4D5F60")).toBe("/atmons/walkthrough?step=2B9F7A1C0E4D5F60");
    expect(buildHref("mekanism-ore-doubling")).toBe("/atmons/builds#mekanism-ore-doubling");
  });

  it("tells a builds proposal from a task proposal", () => {
    expect(isBuildsProposal({ kind: "builds", builds: [] })).toBe(true);
    expect(isBuildsProposal({ reason: "r", changes: [] })).toBe(false);
    expect(isBuildsProposal(null)).toBe(false);
  });
});
