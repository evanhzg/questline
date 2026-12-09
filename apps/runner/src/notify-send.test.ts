import { describe, expect, it } from "vitest";

// The runner runs under Node's ESM loader on the VPS; importing the module there is what broke in 3.5.
describe("notify-send", () => {
  it("loads, with web-push's API reachable", async () => {
    const mod = await import("./notify-send");
    expect(typeof mod.prismaNotify).toBe("function");
  });
});
