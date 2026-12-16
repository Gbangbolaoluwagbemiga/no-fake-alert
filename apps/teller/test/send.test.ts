import { describe, expect, it } from "vitest";
import { oneAtATime } from "../src/chain";

describe("Teller sends one transaction at a time", () => {
  it("builds each call only after the previous one is sent (fresh sequence number)", async () => {
    const send = oneAtATime(3, 1);
    const log: string[] = [];
    const call = (name: string, ms: number) => send(async () => {
      log.push(`build ${name}`);
      return { signAndSend: async () => { await new Promise((r) => setTimeout(r, ms)); log.push(`sent ${name}`); return name; } };
    });
    const [a, b] = await Promise.all([call("release", 20), call("heartbeat", 1)]);
    expect([a, b]).toEqual(["release", "heartbeat"]);
    expect(log).toEqual(["build release", "sent release", "build heartbeat", "sent heartbeat"]);
  });

  it("rebuilds and resends after a stale sequence number, but not after a contract error", async () => {
    const send = oneAtATime(3, 1);
    let builds = 0;
    const ok = await send(async () => {
      builds++;
      return { signAndSend: async () => { if (builds < 2) throw new Error("txBadSeq"); return "landed"; } };
    });
    expect(ok).toBe("landed");
    expect(builds).toBe(2);

    let tries = 0;
    await expect(send(async () => { tries++; return { signAndSend: async () => { throw new Error("Error(Contract, #3)"); } }; })).rejects.toThrow("#3");
    expect(tries).toBe(1);
    // A failure doesn't jam the queue.
    expect(await send(async () => ({ signAndSend: async () => "next" }))).toBe("next");
  });
});
