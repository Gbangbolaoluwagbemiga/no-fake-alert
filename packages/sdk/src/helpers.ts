import { Buffer } from "buffer";
import { clients, reader, type DealView, type Signer } from "./client";
import type { NairaRecipient } from "./generated/escrow";
import { TESTNET, type NfaNetwork } from "./network";
import { sentHash } from "./tx";

/**
 * The few calls an integrator needs, without learning the generated bindings. Each one
 * simulates, signs with `signer` and sends. The signer's `publicKey` is the account that pays
 * the fee; for passkey wallets, pass the wallet's submit function to the generated client
 * instead (see apps/web/src/lib/actions.ts).
 */
export interface Ctx {
  net?: NfaNetwork;
  signer: Signer & { publicKey: string };
}

const escrowOf = (c: Ctx) => clients(c.net ?? TESTNET, c.signer).escrow;
const split32 = (b: Uint8Array) => {
  const out: Buffer[] = [];
  for (let i = 0; i < b.length; i += 32) out.push(Buffer.from(b.subarray(i, i + 32)));
  return out;
};

/**
 * Takes an ad. The contract picks the unique naira amount and the reference; read them from
 * the returned deal. Sell ads need `recipient`: the taker's own account (T34).
 */
export async function openDeal(c: Ctx, o: { adId: number; amount: bigint; recipient?: NairaRecipient }): Promise<{ deal: DealView; tx: string }> {
  const read = reader(c.net ?? TESTNET);
  const before = Number(await read.dealCount());
  const sent = await (await escrowOf(c).take_ad({ ad_id: o.adId, taker: c.signer.publicKey, amount: o.amount, recipient: o.recipient })).signAndSend();
  const n = Number(await read.dealCount());
  for (let i = n - 1; i >= before; i--) {
    const d = await read.deal(i);
    if (d.ad_id === o.adId && (d.payer === c.signer.publicKey || d.locker === c.signer.publicKey)) return { deal: d, tx: sentHash(sent) };
  }
  throw new Error("The deal was opened but isn't readable yet; look it up by the transaction.");
}

/** Releases a deal with a credit proof. Anyone may call it; the USDC goes to the deal's stored payer. */
export async function releaseWithProof(c: Ctx, o: { dealId: bigint; circuitId: string; proof: Uint8Array; publicInputs: Uint8Array }): Promise<string> {
  const tx = await escrowOf(c).release_with_proof({ deal_id: o.dealId, circuit_id: o.circuitId, proof: Buffer.from(o.proof), public_inputs: split32(o.publicInputs) });
  return sentHash(await tx.signAndSend());
}

/** The payer proves a debit to the deal's recipient (T31) and starts the default timer. */
export async function claimPaid(c: Ctx, o: { dealId: bigint; circuitId: string; proof: Uint8Array; publicInputs: Uint8Array }): Promise<string> {
  const tx = await escrowOf(c).claim_paid({ deal_id: o.dealId, circuit_id: o.circuitId, proof: Buffer.from(o.proof), public_inputs: split32(o.publicInputs) });
  return sentHash(await tx.signAndSend());
}

/** "Not received": the locker (or their teller key) flags a PaidClaimed deal; a bond is posted. */
export async function flag(c: Ctx, o: { dealId: bigint }): Promise<string> {
  const tx = await escrowOf(c).flag_not_received({ deal_id: o.dealId, caller: c.signer.publicKey });
  return sentHash(await tx.signAndSend());
}

/** Reads a deal. No signer or fee: a simulation. */
export function getDeal(id: bigint | number, net: NfaNetwork = TESTNET): Promise<DealView> {
  return reader(net).deal(id);
}

/**
 * Calls `onChange` with the deal now and whenever its state changes. Polls (Soroban RPC has
 * no push). Stops by itself once the deal is settled, or when the returned function is called.
 */
export function watchDeal(
  id: bigint | number,
  onChange: (deal: DealView) => void,
  o: { net?: NfaNetwork; intervalMs?: number; read?: (id: bigint | number) => Promise<DealView>; onError?: (e: unknown) => void } = {},
): () => void {
  const read = o.read ?? ((i) => getDeal(i, o.net ?? TESTNET));
  let last: number | null = null;
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const tick = async () => {
    if (stopped) return;
    try {
      const d = await read(id);
      if (stopped) return;
      if (d.state !== last) { last = d.state; onChange(d); }
      if (d.state >= 3) { stopped = true; return; }
    } catch (e) {
      o.onError?.(e);
    }
    if (!stopped) timer = setTimeout(tick, o.intervalMs ?? 3_000);
  };
  void tick();
  return () => { stopped = true; if (timer) clearTimeout(timer); };
}
