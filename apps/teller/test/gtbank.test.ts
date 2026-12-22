import { beforeAll, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { GTBANK_CREDIT } from "@nofakealert/bank-templates";
import { initHasher } from "@nofakealert/prover";
import { LAYOUT_TEMPLATE, signLayoutAlert } from "@nofakealert/testbank";
import { processAlert, type PipelineConfig, type Prover, type TellerChain } from "../src/pipeline";

// GTBank-mode Teller on the LayoutBank fixture (GTBank's body layout, a committed test key).
const root = join(import.meta.dirname, "../../..");
const dir = join(root, "fixtures/testbank/layoutbank");
const priv = readFileSync(join(dir, "layoutbank-test-key.private.pem"), "utf8");
const INBOX = "desk@merchant.example";
const cfg: PipelineConfig = {
  template: LAYOUT_TEMPLATE,
  circuitId: "gtb_credit",
  circuit: { bytecode: "", abi: { parameters: [], return_type: null, error_types: {} } } as never,
  bankPublicKeyPem: readFileSync(join(dir, "layoutbank-test-key.public.pem"), "utf8"),
  alertAddress: INBOX,
  salts: { to: 7n, name: 0n },
};
const prover: Prover = { prove: vi.fn(async () => ({ proof: new Uint8Array(4), publicInputs: new Uint8Array(32 * 14), witnessMs: 1, proveMs: 2 })) };
const created = BigInt(Date.parse("2026-12-24T16:00:00Z") / 1000);

function chainWith(amounts: Record<string, bigint>) {
  const releases: { id: bigint; circuit: string }[] = [];
  const chain: TellerChain = {
    openDealForAmount: async (kobo) => {
      const id = amounts[kobo.toString()];
      return id === undefined ? null : { id, state: 0, nairaKobo: kobo, reference: null, createdAt: created };
    },
    releaseWithProof: async (id, circuit) => { releases.push({ id, circuit }); return "cd".repeat(32); },
  };
  return { chain, releases };
}
const alert = (amountNaira = "50013", to = INBOX) => signLayoutAlert({ to, amountNaira, last4: "3456" }, priv);

beforeAll(async () => { await initHasher(); });

describe("Teller, GTBank mode (body proof)", () => {
  it("the GTBank template is a body proof on the registered circuit", () => {
    expect(GTBANK_CREDIT).toMatchObject({ bankId: "GTBANK", proof: "body", keyBits: 1024, binding: "ToAddress", dkimDomain: "gtbank.com" });
  });

  it("matches a whole-naira body amount to the open deal and releases with the GTBank circuit", async () => {
    const { chain, releases } = chainWith({ "5001300": 9n });
    const r = await processAlert(alert(), cfg, chain, prover);
    expect(r.outcome).toBe("released");
    expect(releases).toEqual([{ id: 9n, circuit: "gtb_credit" }]);
    expect(r.steps.find((s) => s.step === "parsed")).toMatchObject({ amountKobo: "5001300", reference: null, last4: "3456" });
  });

  it("T3: an amount edited in the body is rejected before proving (the header signature alone isn't enough)", async () => {
    const { chain, releases } = chainWith({ "9001300": 9n });
    const forged = alert().replace("NGN&nbsp;50013", "NGN&nbsp;90013");
    const r = await processAlert(forged, cfg, chain, prover);
    expect(r.outcome).toBe("rejected");
    expect(JSON.stringify(r.steps)).toMatch(/signed body hash/);
    expect(releases).toEqual([]);
  });

  it("T30: a GTBank-layout alert to another inbox is rejected", async () => {
    const { chain, releases } = chainWith({ "5001300": 9n });
    const r = await processAlert(alert("50013", "someone.else@example.com"), cfg, chain, prover);
    expect(r.outcome).toBe("rejected");
    expect(releases).toEqual([]);
  });
});
