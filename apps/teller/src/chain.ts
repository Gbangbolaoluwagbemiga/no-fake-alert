import { Keypair } from "@stellar/stellar-sdk";
import { basicNodeSigner } from "@stellar/stellar-sdk/contract";
import { Buffer } from "node:buffer";
import { clients, decodeReference, reader, type NfaNetwork } from "@nofakealert/sdk";
import type { OpenDeal, TellerChain } from "./pipeline";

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
export function rpcChain(net: NfaNetwork, merchant: string, tellerSecret: string): TellerChain & { heartbeat(adId: number): Promise<string>; flagNotReceived(dealId: bigint): Promise<string>; tellerAddress: string } {
  const kp = Keypair.fromSecret(tellerSecret);
  const signer = basicNodeSigner(kp, net.networkPassphrase);
  const { escrow } = clients(net, { publicKey: kp.publicKey(), ...signer });
  const read = reader(net);
  const send = oneAtATime();
  return {
    tellerAddress: kp.publicKey(),
    async openDealForAmount(nairaKobo: bigint): Promise<OpenDeal | null> {
      const id = (await escrow.open_deal_for_amount({ recipient_owner: merchant, naira_kobo: nairaKobo })).result;
      if (id === undefined || id === null) return null;
      const d = await read.deal(id);
      if (d.state > 2) return null;
      return { id: d.id, state: d.state, nairaKobo: d.naira_kobo, reference: decodeReference(d.reference), createdAt: d.created_at, payer: d.payer, payBy: d.pay_by };
    },
    async dealByReference(reference: string): Promise<OpenDeal | null> {
      const d = (await read.recentDeals(100)).find((x) => x.recipient_owner === merchant && decodeReference(x.reference) === reference);
      return d ? { id: d.id, state: d.state, nairaKobo: d.naira_kobo, reference, createdAt: d.created_at, payer: d.payer, payBy: d.pay_by } : null;
    },
    async releaseWithProof(dealId, circuitId, proof, publicInputs) {
      const inputs: Buffer[] = [];
      for (let i = 0; i < publicInputs.length; i += 32) inputs.push(Buffer.from(publicInputs.subarray(i, i + 32)));
      return sentHash(await send(() => escrow.release_with_proof({ deal_id: dealId, circuit_id: circuitId, proof: Buffer.from(proof), public_inputs: inputs })));
    },
    /** Raises "not received" for a PaidClaimed deal; the bond comes from the ad's reserve (Teller mode). */
    async flagNotReceived(dealId: bigint) {
      return sentHash(await send(() => escrow.flag_not_received({ deal_id: dealId, caller: kp.publicKey() })));
    },
    async heartbeat(adId: number) {
      return sentHash(await send(() => escrow.heartbeat({ ad_id: adId })));
    },
  };
}
