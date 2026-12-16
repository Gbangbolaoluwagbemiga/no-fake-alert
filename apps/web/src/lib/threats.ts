/** Mirrors docs/THREAT_MODEL.md. Status is the honest one from that file. */
export type ThreatStatus = "tested" | "partial" | "pending";

export interface Threat {
  id: string;
  attack: string;
  defence: string;
  status: ThreatStatus;
}

export const THREATS: Threat[] = [
  { id: "T1", attack: "Photoshopped screenshot", defence: "Only DKIM-signed bank email proofs are accepted.", status: "tested" },
  { id: "T2", attack: "Spoofed bank SMS", defence: "SMS isn't an accepted input at all.", status: "tested" },
  { id: "T3", attack: "One digit edited", defence: "The bank's DKIM signature breaks; the circuit rejects it.", status: "tested" },
  { id: "T4", attack: "Unsigned text appended (l=)", defence: "Signatures using the l= body-length tag are rejected.", status: "tested" },
  { id: "T5", attack: "Duplicate headers", defence: "Duplicate From, To, Subject or Date headers are rejected.", status: "tested" },
  { id: "T6", attack: "Marketing or other domain", defence: "d= and From must match the registry's pinned domains.", status: "tested" },
  { id: "T7", attack: "Same email, two deals", defence: "A global nullifier set: each alert settles once.", status: "tested" },
  { id: "T8", attack: "Alert dated before the deal", defence: "The signed Date must be after the deal opened.", status: "tested" },
  { id: "T9", attack: "Wrong or partial amount", defence: "Exact kobo match against the deal's unique amount.", status: "tested" },
  { id: "T10", attack: "Paid to another account", defence: "The recipient's account digits must match.", status: "tested" },
  { id: "T11", attack: "Front-running a proof", defence: "Funds go to the payer stored on the deal, not the caller.", status: "tested" },
  { id: "T12", attack: "Bank key rotation", defence: "Registry keys carry validity windows.", status: "tested" },
  { id: "T13", attack: "Malicious registry admin", defence: "Timelocked additions, events, immediate revoke. Multisig: pending.", status: "partial" },
  { id: "T14", attack: "Locker stalls after payment", defence: "A debit proof starts a default timer that pays the payer.", status: "tested" },
  { id: "T15", attack: "Debited, never credited", defence: "Bonded flag, arbiter, session-ID trace.", status: "partial" },
  { id: "T16", attack: "Griefing flags", defence: "The flagger's bond is slashed; reputation hit.", status: "tested" },
  { id: "T17", attack: "Payer ignores a dispute", defence: "Default ruling to the locker after the evidence window.", status: "tested" },
  { id: "T18", attack: "Arbiter misses the deadline", defence: "The dispute is reassigned.", status: "tested" },
  { id: "T19", attack: "Stolen-account payment", defence: "KYC-backed sender-name match; hold on mismatch.", status: "pending" },
  { id: "T20", attack: "Inbox data leak", defence: "Proving happens on your device; only hashes leave.", status: "partial" },
  { id: "T21", attack: "Prompt injection on Teller", defence: "The money path has no LLM; email text is never an instruction.", status: "tested" },
  { id: "T22", attack: "Relayer abuse", defence: "Allowlist, rate limits, per-deal cap, fee cap.", status: "tested" },
  { id: "T23", attack: "Withdraw locked liquidity", defence: "Only unlocked liquidity can be withdrawn.", status: "tested" },
  { id: "T24", attack: "Double finalisation", defence: "State is written before transfers; property tests.", status: "tested" },
  { id: "T25", attack: "Debit proven, then reversed", defence: "Teller auto-flags; default only while Teller is live.", status: "partial" },
  { id: "T26", attack: "Narration truncated", defence: "Unique amounts are the primary match.", status: "tested" },
  { id: "T27", attack: "Shared email-service signature", defence: "Only a bank-owned d= is accepted.", status: "tested" },
  { id: "T28", attack: "Merchant offline to stall", defence: "Escalation to an arbiter after 24h.", status: "tested" },
  { id: "T29", attack: "Honest transfer flagged late", defence: "A late credit proof auto-resolves and refunds bonds.", status: "tested" },
  { id: "T30", attack: "Self-transfer between own accounts", defence: "The proof binds the recipient's salted inbox hash.", status: "tested" },
  { id: "T31", attack: "Debit to the wrong person", defence: "Debit proofs must show the recipient.", status: "partial" },
  { id: "T32", attack: "Teller key stolen", defence: "It can only heartbeat and flag. Never move funds.", status: "tested" },
  { id: "T33", attack: "Fake heartbeats", defence: "Heartbeats need the ad's own Teller key.", status: "tested" },
  { id: "T34", attack: "Sell deal paid to wrong person", defence: "The recipient is stored per deal.", status: "tested" },
  { id: "T35", attack: "Sure loss turned into arbitration", defence: "Escalation requires that default isn't available.", status: "tested" },
  { id: "T36", attack: "Two deals, same amount", defence: "One open deal per merchant and amount.", status: "tested" },
  { id: "T37", attack: "Late credit leaves bonds dangling", defence: "Bonds return and the dispute closes.", status: "tested" },
];
