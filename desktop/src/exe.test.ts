import { describe, expect, it } from "vitest";
import { readCode } from "./exe";

const code = (o: unknown) => `QL1-${Buffer.from(JSON.stringify(o)).toString("base64url")}`;

describe("connection code", () => {
  it("reads the site and token the site gave", () => {
    expect(readCode(`  ${code({ u: "https://q.test/", t: "qld_x" })}\n`)).toEqual({
      url: "https://q.test",
      token: "qld_x",
    });
  });

  it("refuses anything else", () => {
    expect(readCode("qld_x")).toBeNull();
    expect(readCode("QL1-not json")).toBeNull();
    expect(readCode(code({ u: "file:///c:/x", t: "qld_x" }))).toBeNull();
    expect(readCode(code({ u: "https://q.test" }))).toBeNull();
  });
});
