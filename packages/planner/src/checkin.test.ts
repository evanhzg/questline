import { describe, expect, it } from "vitest";
import { sessionMinutes } from "./checkin";

const at = (hm: string) => new Date(`2026-12-10T${hm}:00Z`);
const block = { startsAt: at("19:00"), endsAt: at("20:00") };

describe("sessionMinutes", () => {
  it("counts the part of a session inside the block, to 5 minutes", () => {
    expect(
      sessionMinutes(block, [{ startedAt: at("18:30"), endedAt: at("19:42") }], at("21:00")),
    ).toBe(40);
  });
  it("counts overlapping sessions once", () => {
    const s = [
      { startedAt: at("19:00"), endedAt: at("19:30") },
      { startedAt: at("19:20"), endedAt: at("19:50") },
    ];
    expect(sessionMinutes(block, s, at("21:00"))).toBe(50);
  });
  it("counts an open session up to now, and never more than the block", () => {
    expect(sessionMinutes(block, [{ startedAt: at("19:10"), endedAt: null }], at("19:40"))).toBe(
      30,
    );
    expect(sessionMinutes(block, [{ startedAt: at("17:00"), endedAt: null }], at("23:00"))).toBe(
      60,
    );
  });
  it("is null with no overlap", () => {
    expect(
      sessionMinutes(block, [{ startedAt: at("20:00"), endedAt: at("21:00") }], at("22:00")),
    ).toBeNull();
    expect(sessionMinutes(block, [], at("22:00"))).toBeNull();
  });
});
