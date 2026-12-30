import { describe, expect, it } from "vitest";
import { ReceiptUncheckedError, TESTNET, type ReceiptCheck } from "@nofakealert/sdk";
import { openStore } from "../src/store";
import { receipts } from "../src/receipts";

const b64 = (n: number, fill = 1) => Buffer.alloc(n, fill).toString("base64");
const ok = (nullifier: string): ReceiptCheck => ({
  ok: true,
  keyRegistered: true,
  alertSpent: false,
  facts: { bankId: "TESTBANK", kind: "credit", amountKobo: 5_001_300n, accountLast4: "3456", showsAccount: true, timestamp: 1_766_000_000, reference: null, nullifier },
});

async function setup(check: (r: { proof: Uint8Array }) => Promise<ReceiptCheck>) {
  const store = await openStore(undefined);
  const app = receipts({ net: TESTNET, store, ip: () => "1.2.3.4", check: check as never });
  const post = (body: unknown) => app.request("/", { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" } });
  return { app, post };
}

describe("payment receipts", () => {
  it("stores only proofs Stellar's verifier accepts, and serves the raw bytes for re-checking", async () => {
    const { app, post } = await setup(async (r) => (r.proof[0] === 1 ? ok("aa") : { ok: false, reason: "Stellar's verifier rejected this proof." }));
    const bad = await post({ circuit: "tb_credit", proof: b64(64, 2), publicInputs: b64(64) });
    expect(bad.status).toBe(422);
    expect((await bad.json()).error).toMatch(/rejected/);

    const good = await post({ circuit: "tb_credit", proof: b64(64), publicInputs: b64(64) });
    expect(good.status).toBe(201);
    const { id } = (await good.json()) as { id: string };
    const got = (await (await app.request(`/${id}`)).json()) as { proof: string; publicInputs: string; circuit: string };
    expect(got).toMatchObject({ circuit: "tb_credit", proof: b64(64), publicInputs: b64(64) });
  });

  it("answers 503, not a rejection, when Stellar can't check the proof, and stores it on the next try", async () => {
    let down = true;
    const { post } = await setup(async () => { if (down) throw new ReceiptUncheckedError(); return ok("dd"); });
    const body = { circuit: "tb_credit", proof: b64(64), publicInputs: b64(64) };
    const r = await post(body);
    expect(r.status).toBe(503);
    expect((await r.json()).error).toMatch(/couldn't be checked/);
    down = false;
    expect((await post(body)).status).toBe(201);
  });

  it("refuses a proof signed by a key that isn't in the registry, whatever bank it names", async () => {
    const { post } = await setup(async () => ({ ...ok("ee"), keyRegistered: false }) as ReceiptCheck);
    const r = await post({ circuit: "acc_cr2048", proof: b64(64), publicInputs: b64(64) });
    expect(r.status).toBe(422);
    expect((await r.json()).error).toMatch(/registry/);
  });

  it("the same bytes give the same receipt; another proof of the same alert is listed on both", async () => {
    const { app, post } = await setup(async () => ok("bb"));
    const a = (await (await post({ circuit: "tb_credit", proof: b64(64), publicInputs: b64(64) })).json()) as { id: string };
    const again = (await (await post({ circuit: "tb_credit", proof: b64(64), publicInputs: b64(64) })).json()) as { id: string; sameAlert: string[] };
    expect(again.id).toBe(a.id);
    // A second proof of the same email (fresh salts) is a different receipt with the same nullifier.
    const b = (await (await post({ circuit: "tb_credit", proof: b64(64, 7), publicInputs: b64(64) })).json()) as { id: string; sameAlert: string[] };
    expect(b.id).not.toBe(a.id);
    expect(b.sameAlert).toEqual([a.id, b.id]);
    expect(((await (await app.request(`/${a.id}`)).json()) as { sameAlert: string[] }).sameAlert).toEqual([a.id, b.id]);
  });

  it("rejects malformed bodies and unknown ids without touching the chain", async () => {
    let calls = 0;
    const { app, post } = await setup(async () => { calls++; return ok("cc"); });
    expect((await post({ circuit: "../etc", proof: b64(8), publicInputs: b64(32) })).status).toBe(400);
    expect((await post({ circuit: "tb_credit", proof: "not base64!", publicInputs: b64(32) })).status).toBe(400);
    expect((await post({ circuit: "tb_credit", proof: b64(40_000), publicInputs: b64(32) })).status).toBe(400);
    expect((await app.request("/zzzz")).status).toBe(404);
    expect((await app.request("/0123456789abcdef0123")).status).toBe(404);
    expect(calls).toBe(0);
  });

  it("limits new receipts per IP", async () => {
    const { post } = await setup(async () => ok("dd"));
    const codes: number[] = [];
    for (let i = 0; i < 22; i++) codes.push((await post({ circuit: "tb_credit", proof: b64(64, i + 10), publicInputs: b64(64) })).status);
    expect(codes.filter((c) => c === 201)).toHaveLength(20);
    expect(codes.at(-1)).toBe(429);
  });
});
