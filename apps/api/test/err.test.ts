import { describe, expect, it } from "vitest";
import { errMsg } from "../src/err";

describe("errMsg", () => {
  it("never logs [object Object] for the plain objects RPC calls throw", () => {
    expect(errMsg({ code: -32600, message: "simulation failed" })).toBe('{"code":-32600,"message":"simulation failed"}');
    expect(errMsg(new Error("tx failed"))).toBe("tx failed");
    expect(errMsg("plain")).toBe("plain");
    expect(errMsg("x".repeat(500)).length).toBe(300);
  });
  it("survives objects that can't be serialised", () => {
    const loop: Record<string, unknown> = {};
    loop.self = loop;
    expect(errMsg(loop)).toBe("[object Object]");
  });
});
