"use client";

import { Buffer } from "buffer";

/**
 * A seller's naira receiving details for sell deals (they lock USDC, the desk pays naira).
 * The salt that hides their alert address on-chain is generated here and stays in this
 * browser: with it they can prove their own credit alert later; without it, nobody can link
 * the on-chain hash to the address (CLAUDE.md 1.1a).
 */
export interface SellerProfile {
  /** Demo TestBank inbox; the API derives the same address from the wallet (apps/api/src/sell.ts). */
  inbox: string;
  last4: string;
  toSalt: string;
}

export const sellerInbox = (address: string) => `${address.slice(0, 12).toLowerCase()}@user.testbank.nfa`;

const key = (address: string) => `nfa.seller.${address}`;

function randomField(): bigint {
  const b = crypto.getRandomValues(new Uint8Array(16));
  return BigInt("0x" + Array.from(b, (x) => x.toString(16).padStart(2, "0")).join(""));
}

export function sellerProfile(address: string): SellerProfile {
  const raw = localStorage.getItem(key(address));
  if (raw) return JSON.parse(raw) as SellerProfile;
  const digits = crypto.getRandomValues(new Uint16Array(1))[0]! % 9000 + 1000;
  const p: SellerProfile = { inbox: sellerInbox(address), last4: String(digits), toSalt: randomField().toString() };
  localStorage.setItem(key(address), JSON.stringify(p));
  return p;
}

const hex32 = (v: bigint) => Buffer.from(v.toString(16).padStart(64, "0"), "hex");

/** The recipient a sell deal stores: bank, salted inbox hash, last 4. Name binding is left out (zero): last 4 binds the debit (T31). */
export async function sellerRecipient(address: string) {
  const p = sellerProfile(address);
  const { initHasher, commitments } = await import("@nofakealert/prover/browser");
  await initHasher();
  return {
    profile: p,
    recipient: {
      bank_id: "TESTBANK",
      email_hash: hex32(commitments.toAddress(p.inbox, BigInt(p.toSalt))),
      last4: Number(p.last4),
      name_hash: Buffer.alloc(32),
    },
  };
}
