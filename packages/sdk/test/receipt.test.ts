import { describe, expect, it } from "vitest";
import { checkReceipt } from "../src/receipt";

describe("checkReceipt input checks (no network)", () => {
  it("refuses bad circuit ids and sizes before calling the chain", async () => {
    const p = new Uint8Array(64);
    expect(await checkReceipt({ circuit: "../x", proof: p, publicInputs: new Uint8Array(32) })).toMatchObject({ ok: false, reason: "Unknown circuit." });
    expect(await checkReceipt({ circuit: "tb_credit", proof: new Uint8Array(0), publicInputs: new Uint8Array(32) })).toMatchObject({ ok: false });
    expect(await checkReceipt({ circuit: "tb_credit", proof: new Uint8Array(40_000), publicInputs: new Uint8Array(32) })).toMatchObject({ ok: false });
    expect(await checkReceipt({ circuit: "tb_credit", proof: p, publicInputs: new Uint8Array(33) })).toMatchObject({ ok: false });
    expect(await checkReceipt({ circuit: "tb_credit", proof: p, publicInputs: new Uint8Array(65 * 32) })).toMatchObject({ ok: false });
  });
});
