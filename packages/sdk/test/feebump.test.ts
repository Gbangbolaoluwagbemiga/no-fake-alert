import { describe, expect, it } from "vitest";
import { isFeeOverflow } from "../src/feebump";

describe("fee-bump fallback", () => {
  it("recognises only the SDK's uint32 fee refusal", () => {
    expect(isFeeOverflow(new Error("Total fee (baseFee * operations + resourceFee) exceeds the maximum uint32 value (4294967295). Got 4837129523."))).toBe(true);
    expect(isFeeOverflow(new Error("Error(Contract, #110)"))).toBe(false);
    expect(isFeeOverflow("tx_bad_seq")).toBe(false);
  });
});

describe.skipIf(!process.env.NFA_LIVE)("fee-bump fallback on testnet (NFA_LIVE=1)", () => {
  it("a call too expensive for a uint32 fee goes through as a fee-bump, and its result comes back", async () => {
    const { Keypair } = await import("@stellar/stellar-sdk");
    const { basicNodeSigner } = await import("@stellar/stellar-sdk/contract");
    const { randomBytes } = await import("node:crypto");
    const { TESTNET, clients, sendWithFeeBumpFallback, isFeeOverflow: overflow } = await import("../src/index");
    const kp = Keypair.random();
    expect((await fetch(`https://friendbot.stellar.org/?addr=${kp.publicKey()}`)).ok).toBe(true);
    const { attest } = clients(TESTNET, { publicKey: kp.publicKey(), ...basicNodeSigner(kp, TESTNET.networkPassphrase) });
    const args = {
      platform: kp.publicKey(), order_id: randomBytes(32),
      terms: { bank_id: "TESTBANK", recipient_email_hash: randomBytes(32), recipient_last4: 1234, amount_kobo: 5_000_000n, add_offset: true, expires_in: 600n },
    };
    // The plain path is refused while testnet rent is this high (the reason the fallback exists).
    const plain = await attest.open_order(args).then(() => null, (e: unknown) => e);
    if (plain) expect(overflow(plain)).toBe(true);
    console.log(plain ? "plain path refused (fee above uint32): testing the fallback" : "plain path succeeded: rent is normal again");
    const sent = (await sendWithFeeBumpFallback(TESTNET, () => attest.open_order({ ...args, order_id: randomBytes(32) }))) as { result: unknown; getTransactionResponse: { txHash: string } };
    expect(sent.getTransactionResponse.txHash).toMatch(/^[0-9a-f]{64}$/);
    expect(sent.result).toBeTruthy();
    if (plain) {
      const tx = (await (await fetch(`https://horizon-testnet.stellar.org/transactions/${sent.getTransactionResponse.txHash}`)).json()) as { fee_bump_transaction?: unknown; successful: boolean };
      expect(tx.successful).toBe(true);
      expect(tx.fee_bump_transaction).toBeTruthy();
    }
  }, 180_000);
});
