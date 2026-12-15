import type { Deal } from "./generated/escrow";

export const DEAL_STATE = ["Funded", "PaidClaimed", "Disputed", "Released", "Refunded", "Resolved"] as const;
export type DealStateName = (typeof DEAL_STATE)[number];

export const DEAL_STATE_LABEL: Record<DealStateName, string> = {
  Funded: "Waiting for payment",
  PaidClaimed: "Payer says paid",
  Disputed: "In dispute",
  Released: "Released",
  Refunded: "Refunded",
  Resolved: "Resolved",
};

export const stateName = (s: number): DealStateName => DEAL_STATE[s] ?? "Funded";
export const isTerminal = (s: number) => s >= 3;

/** Seconds a released deal took from opening to release, or null while open. */
export function releaseSecs(d: Pick<Deal, "state" | "created_at" | "settled_at">): number | null {
  return d.state === 3 && d.settled_at > 0n ? Number(d.settled_at - d.created_at) : null;
}
