import { describe, expect, it } from "vitest";
import { AUTH_CODE_RE, decodeShareCode, encodeShareCode } from "./sharecode";

describe("share codes", () => {
  it("decodes a known code", () => {
    expect(decodeShareCode("CSGO-GADqf-jjyJ8-cSP2r-smZRo-TO2xK")).toEqual({
      matchId: "3230642215713767580",
      reservationId: "3230647599455273103",
      tvPort: 55788,
    });
  });

  it("encodes back to the same code", () => {
    for (const code of ["CSGO-GADqf-jjyJ8-cSP2r-smZRo-TO2xK", "CSGO-AAAAA-AAAAA-AAAAA-AAAAA-AAAAA"])
      expect(encodeShareCode(decodeShareCode(code))).toBe(code);
  });

  it("refuses what is not a code", () => {
    expect(() => decodeShareCode("CSGO-GADqf-jjyJ8-cSP2r-smZRo")).toThrow();
    expect(() => decodeShareCode("CSGO-GADqf-jjyJ8-cSP2r-smZRo-TO2x0")).toThrow(); // 0 is not used
    expect(AUTH_CODE_RE.test("AAAA-BBBBB-CCCC")).toBe(true);
    expect(AUTH_CODE_RE.test("aaaa-bbbbb-cccc")).toBe(false);
  });
});
