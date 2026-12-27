import { z } from "zod";
import { RECEIPT_LIMITS, type NfaNetwork } from "@nofakealert/sdk";

/**
 * "Use my own bank account" on the demo platforms: the visitor is the merchant and pays their
 * own account with real naira. The server never sees the email or the address, only a salted
 * hash, the last 4 digits and, later, the proof made in their browser. NFA never touches the money.
 */

/** Banks whose alerts for money received can be proven, with the circuit that proves them. */
export const ownBankCircuits = (net: NfaNetwork) => ({ GTBANK: net.circuits.gtbankCredit, ZENITH: net.circuits.zenithCredit, TESTBANK: net.circuits.testbankCredit }) as const;
export type OwnBank = keyof ReturnType<typeof ownBankCircuits>;

/** Real transfers take longer than the TestBank demo's, so these orders stay open for 2 hours. */
export const OWN_ORDER_SECS = 7200;

export const ownOrderBody = z.object({
  bank: z.enum(["GTBANK", "ZENITH", "TESTBANK"]),
  naira: z.number().int().min(100).max(10_000),
  /** Salted hash of the visitor's alert address, or of the account holder for Zenith (D-049). Never zero: the proof must bind the recipient (T30). */
  emailHash: z.string().regex(/^[0-9a-f]{64}$/).refine((h) => !/^0+$/.test(h)),
  last4: z.number().int().min(0).max(9999),
});

const b64 = (bytes: number) => z.string().max(Math.ceil((bytes * 4) / 3) + 8).regex(/^[A-Za-z0-9+/]+={0,2}$/);
export const ownProofBody = z.object({ proof: b64(RECEIPT_LIMITS.proofBytes), publicInputs: b64(RECEIPT_LIMITS.publicInputs * 32) });
