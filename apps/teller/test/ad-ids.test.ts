import { describe, expect, it } from "vitest";
import { parseAdIds } from "../src/ad-ids";

describe("AD_IDS", () => {
  it("an empty list means no ads (not ad 0, which belongs to someone else)", () => {
    expect(parseAdIds("")).toEqual([]);
    expect(parseAdIds(" , ")).toEqual([]);
  });
  it("reads comma-separated ids and skips junk", () => {
    expect(parseAdIds("3, 7,x,-1,0")).toEqual([3, 7, 0]);
  });
});
