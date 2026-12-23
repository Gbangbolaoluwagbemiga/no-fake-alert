import { describe, expect, it } from "vitest";
import { cloudTeller } from "../src/cloud-teller";
import { cloudOrderTag } from "../src/demo-platforms";
import { jobTag } from "../../teller/src/link-access";

const TOKEN = "t".repeat(48);
function fakeFetch(handler: (url: string, init: RequestInit) => { status: number; body: unknown }) {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  const f = (async (url: string, init: RequestInit = {}) => {
    calls.push({ url, init });
    const r = handler(url, init);
    return new Response(JSON.stringify(r.body), { status: r.status, headers: { "content-type": "application/json" } });
  }) as unknown as typeof fetch;
  return { f, calls };
}

describe("cloud Teller client", () => {
  it("delivers an alert to the Teller's inbox with its bearer token and returns the job id", async () => {
    const { f, calls } = fakeFetch(() => ({ status: 202, body: { jobId: "abc-1" } }));
    const t = cloudTeller({ url: "https://teller.example/", token: TOKEN, adId: 11 }, f);
    expect(await t.deliver("DKIM-Signature: x\r\n\r\nbody", "42", true)).toBe("abc-1");
    expect(calls[0]!.url).toBe("https://teller.example/inbox?deal=42&tampered=1");
    expect((calls[0]!.init.headers as Record<string, string>).authorization).toBe(`Bearer ${TOKEN}`);
    expect(calls[0]!.init.body).toContain("DKIM-Signature");
  });

  it("files a platform order's alert under its order tag, which the Teller accepts", async () => {
    const { f, calls } = fakeFetch(() => ({ status: 202, body: { jobId: "j" } }));
    const tag = cloudOrderTag("ab".repeat(32));
    await cloudTeller({ url: "https://teller.example", token: TOKEN, adId: 11 }, f).deliver("DKIM-Signature: x", tag, false);
    expect(calls[0]!.url).toBe(`https://teller.example/inbox?deal=order-${"ab".repeat(32)}`);
    expect(jobTag(tag)).toBe(tag);
  });

  it("surfaces the Teller's refusal, so the buyer's balance isn't debited", async () => {
    const { f } = fakeFetch(() => ({ status: 404, body: { error: "not found" } }));
    const t = cloudTeller({ url: "https://teller.example", token: TOKEN, adId: 11 }, f);
    await expect(t.deliver("x", "1", false)).rejects.toThrow(/cloud Teller \/inbox: not found/);
  });

  it("reports a job as running until the Teller marks it done", async () => {
    const { f } = fakeFetch(() => ({ status: 200, body: { jobs: [
      { id: "a", outcome: "held", done: false, tx: null, steps: [{ step: "received" }] },
      { id: "b", outcome: "released", done: true, tx: "ff", steps: [] },
    ] } }));
    const jobs = await cloudTeller({ url: "https://teller.example", token: TOKEN, adId: 11 }, f).jobs("7");
    expect(jobs.map((j) => j.outcome)).toEqual(["running", "released"]);
  });

  it("treats an unreachable Teller as offline", async () => {
    const f = (async () => { throw new Error("ECONNREFUSED"); }) as unknown as typeof fetch;
    expect(await cloudTeller({ url: "https://teller.example", token: TOKEN, adId: 11 }, f).health()).toBeNull();
  });
});
