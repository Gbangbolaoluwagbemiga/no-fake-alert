import { Keypair } from "@stellar/stellar-sdk";
import { basicNodeSigner } from "@stellar/stellar-sdk/contract";
import { Buffer } from "node:buffer";
import { clients, decodeReference, invokeWithFeeBump, isFeeOverflow, reader, type NfaNetwork } from "@nofakealert/sdk";
import type { OpenDeal, OpenOrder, TellerChain } from "./pipeline";

/** The merchant's committed recipient, as platforms put it in their nfa-attest orders. */
export interface AttestRecipient {
  bankId: string;
  /** Salted alert-inbox hash (32 bytes). */
  emailHash: Uint8Array;
  last4: number;
}

/** The hash of a sent transaction, whichever field this SDK version fills. */
export function sentHash(sent: { sendTransactionResponse?: { hash?: string }; getTransactionResponse?: { txHash?: string } }): string {
  return sent.getTransactionResponse?.txHash ?? sent.sendTransactionResponse?.hash ?? "";
}

const TRANSIENT = /TRY_AGAIN_LATER|tx_bad_seq|txBadSeq|txTooLate|timeout|ECONNRESET|503|504/i;

/**
 * Sends one transaction at a time for an account. Each call is built (simulated) inside the
 * queue so it sees the current sequence number, and a transient failure rebuilds and resends.
 * Without this a heartbeat sent while a release was in flight could leave the release with a
 * stale sequence number and fail.
 */
export function oneAtATime(attempts = 3, waitMs = 2000) {
  let tail: Promise<unknown> = Promise.resolve();
  return function send<T>(build: () => Promise<{ signAndSend(): Promise<T> }>): Promise<T> {
    const run = tail.then(async () => {
      for (let i = 1; ; i++) {
        try {
          return await (await build()).signAndSend();
        } catch (e) {
          if (i >= attempts || !TRANSIENT.test(String((e as Error)?.message ?? e))) throw e;
          await new Promise((r) => setTimeout(r, waitMs * i));
        }
      }
    });
    tail = run.catch(() => undefined);
    return run;
  };
}

/**
 * Chain access for one merchant, signed by the scoped Teller key only. The escrow lets that
 * key heartbeat and flag; release_with_proof needs no special key at all (anyone may relay a
 * valid proof), so a stolen Teller key can never move funds (T32).
 */
export function rpcChain(net: NfaNetwork, merchant: string, tellerSecret: string, attestRecipient?: AttestRecipient): TellerChain & { heartbeat(adId: number): Promise<string>; flagNotReceived(dealId: bigint): Promise<string>; tellerAddress: string } {
  const kp = Keypair.fromSecret(tellerSecret);
  const signer = basicNodeSigner(kp, net.networkPassphrase);
  const { escrow, attest, verifier } = clients(net, { publicKey: kp.publicKey(), ...signer });
  const read = reader(net);
  const send = oneAtATime();
  /**
   * Sends a call; if its fee won't fit a transaction's uint32 fee field (testnet write prices
   * spiked in December 2026), resends the same call as a fee-bump paid by the Teller key.
   */
  const call = async <T>(c: { spec: { funcArgsToScVals(fn: string, args: object): import("@stellar/stellar-sdk").xdr.ScVal[] }; options: { contractId: string } }, fn: string, args: object, build: () => Promise<{ signAndSend(): Promise<T> }>): Promise<string> => {
    try {
      return sentHash((await send(build)) as Parameters<typeof sentHash>[0]);
    } catch (e) {
      if (!isFeeOverflow(e)) throw e;
      return send(async () => ({ signAndSend: () => invokeWithFeeBump(net, kp, c.options.contractId, fn, c.spec.funcArgsToScVals(fn, args)) }));
    }
  };
  return {
    tellerAddress: kp.publicKey(),
    async openDealForAmount(nairaKobo: bigint): Promise<OpenDeal | null> {
      const id = (await escrow.open_deal_for_amount({ recipient_owner: merchant, naira_kobo: nairaKobo })).result;
      if (id === undefined || id === null) return null;
      const d = await read.deal(id);
      if (d.state > 2) return null;
      return { id: d.id, state: d.state, nairaKobo: d.naira_kobo, reference: decodeReference(d.reference), createdAt: d.created_at, payer: d.payer, payBy: d.pay_by };
    },
    async nullifierUsed(nullifierHex: string) {
      return (await verifier.is_nullifier_used({ nullifier: Buffer.from(nullifierHex, "hex") })).result === true;
    },
    async dealByReference(reference: string): Promise<OpenDeal | null> {
      const d = (await read.recentDeals(100)).find((x) => x.recipient_owner === merchant && decodeReference(x.reference) === reference);
      return d ? { id: d.id, state: d.state, nairaKobo: d.naira_kobo, reference, createdAt: d.created_at, payer: d.payer, payBy: d.pay_by } : null;
    },
    async releaseWithProof(dealId, circuitId, proof, publicInputs) {
      const inputs: Buffer[] = [];
      for (let i = 0; i < publicInputs.length; i += 32) inputs.push(Buffer.from(publicInputs.subarray(i, i + 32)));
      const args = { deal_id: dealId, circuit_id: circuitId, proof: Buffer.from(proof), public_inputs: inputs };
      return call(escrow, "release_with_proof", args, () => escrow.release_with_proof(args));
    },
    // Any-platform mode: only with the merchant's recipient commitment and a deployed attest contract.
    ...(attestRecipient && net.contracts.attest ? {
      async openOrderForAmount(nairaKobo: bigint): Promise<OpenOrder | null> {
        const o = (await attest.order_for_amount({
          bank_id: attestRecipient.bankId, recipient_email_hash: Buffer.from(attestRecipient.emailHash), recipient_last4: attestRecipient.last4, amount_kobo: nairaKobo,
        })).result;
        if (!o) return null;
        return { platform: o.platform, orderId: Buffer.from(o.order_id).toString("hex"), amountKobo: o.amount_kobo, reference: decodeReference(o.reference), createdAt: o.created_at, expiresAt: o.expires_at };
      },
      async submitOrderProof(platform: string, orderId: string, circuitId: string, proof: Uint8Array, publicInputs: Uint8Array) {
        const inputs: Buffer[] = [];
        for (let i = 0; i < publicInputs.length; i += 32) inputs.push(Buffer.from(publicInputs.subarray(i, i + 32)));
        const args = { platform, order_id: Buffer.from(orderId, "hex"), circuit_id: circuitId, proof: Buffer.from(proof), public_inputs: inputs };
        return call(attest, "submit_proof", args, () => attest.submit_proof(args));
      },
    } : {}),
    /** Raises "not received" for a PaidClaimed deal; the bond comes from the ad's reserve (Teller mode). */
    async flagNotReceived(dealId: bigint) {
      const args = { deal_id: dealId, caller: kp.publicKey() };
      return call(escrow, "flag_not_received", args, () => escrow.flag_not_received(args));
    },
    async heartbeat(adId: number) {
      return call(escrow, "heartbeat", { ad_id: adId }, () => escrow.heartbeat({ ad_id: adId }));
    },
  };
}
