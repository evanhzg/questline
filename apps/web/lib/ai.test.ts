import { describe, expect, it } from "vitest";
import { aiJobs } from "./ai";

describe("aiJobs", () => {
  it("lists the jobs the runner can run, with the plan's model and effort", () => {
    expect(aiJobs()).toEqual([
      expect.objectContaining({
        job: "ping",
        label: "Connection test",
        provider: "claude",
        tableModel: "haiku",
        tableEffort: "low",
        alwaysAsk: false,
      }),
      expect.objectContaining({
        job: "nightly_plan",
        label: "Nightly goals",
        provider: "claude",
        tableModel: "sonnet",
        tableEffort: "high",
      }),
    ]);
  });
});
