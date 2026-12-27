/**
 * One definition per supported bank alert. A template says which DKIM domain to trust,
 * how the bank binds the recipient, which circuit proves it, and how to find the fields
 * the circuit needs. Adding a bank = adding a template + a circuit package (docs/ADD_A_BANK.md).
 */

import { GTBANK_CREDIT } from "./gtbank";
import { OPAY_DEBIT } from "./opay";

export type AlertKind = "credit" | "debit";
/**
 * How a proof shows who was paid (CLAUDE.md 1.1a): the signed To: address, account digits in the
 * signed body, or the account holder's name and visible digits there (a salted hash that the
 * contracts compare in the same slot as the address hash, so it is registered as ToAddress; D-049).
 */
export type BindingMethod = "ToAddress" | "BodyAccount" | "BodyHolder";

export interface SubjectFields {
  amount: string; // as printed, e.g. "50,013.00"
  /** Credit: the credited account. Debit: the payer's own account. */
  last4: string;
  /** Credit: the sender's name. Debit: the recipient's name. Its length is the circuit's name_len. */
  name: string;
  narration: string;
  /** Debit only: the account the payer sent to (T31). */
  recipientLast4?: string;
  /** Debit only: the NIBSS-style session ID, output as a hash for the arbiter (T15). */
  sessionId?: string;
}

export interface BankTemplate {
  /** Registry bank id (a short symbol on-chain). */
  bankId: string;
  kind: AlertKind;
  /** Noir package under circuits/ and the verifier circuit id. */
  circuit: string;
  dkimDomain: string;
  fromDomain: string;
  binding: BindingMethod;
  /** The mailbox (up to and including "@") alerts must come from, when the bank's key may sign other mail too. */
  sender?: string;
  maxHeaderLength: number;
  keyBits: 1024 | 2048;
  /** Parses the signed Subject; returns null when it isn't this template's alert. */
  parseSubject(subject: string): SubjectFields | null;
  /** "header" (default): every field is in signed headers. "body": fields are read from the signed body. */
  proof?: "header" | "body";
  /** Body templates: the most body bytes the circuit hashes (from the first field read to the end). */
  maxBodyTail?: number;
  /** Body templates: finds the fields in the relaxed-canonical body; null if it isn't this alert. */
  parseBody?(canonicalBody: string): BodyFields | null;
}

/** What a body template reads, with byte offsets into the canonical body. */
export interface BodyFields {
  kind: AlertKind;
  /** Whole naira as printed, digits only. */
  amountNaira: string;
  last4: string;
  /** Offset of the first byte the circuit anchors on. */
  creditAt: number;
  /** Where the soft line break falls inside the bank's fixed sentence. */
  wrapAt: number;
  /** Offset of the Amount row. */
  amountAt: number;
}

const TESTBANK_CREDIT_SUBJECT = /^TestBank Credit: NGN ([0-9][0-9,]*\.[0-9]{2}) to \*\*\*\*([0-9]{4}) from ([A-Z .'-]+); narr: (.*)$/;

/** TESTBANK: a fictional bank run locally so anyone can test the full flow without a Nigerian account. */
export const TESTBANK_CREDIT: BankTemplate = {
  bankId: "TESTBANK",
  kind: "credit",
  circuit: "testbank_credit",
  dkimDomain: "alerts.testbank.nfa",
  fromDomain: "testbank.nfa",
  binding: "ToAddress",
  maxHeaderLength: 1024,
  keyBits: 2048,
  parseSubject(subject) {
    const m = TESTBANK_CREDIT_SUBJECT.exec(subject);
    if (!m) return null;
    return { amount: m[1]!, last4: m[2]!, name: m[3]!, narration: m[4]! };
  },
};

const TESTBANK_DEBIT_SUBJECT = /^TestBank Debit: NGN ([0-9][0-9,]*\.[0-9]{2}) from \*\*\*\*([0-9]{4}) to \*\*\*\*([0-9]{4}) \(([A-Z .'-]+)\); sess: ([0-9]{30}); narr: (.*)$/;

/** TESTBANK debit alert: proves the payer sent the money and to whom (payer protection). */
export const TESTBANK_DEBIT: BankTemplate = {
  bankId: "TESTBANK",
  kind: "debit",
  circuit: "testbank_debit",
  dkimDomain: "alerts.testbank.nfa",
  fromDomain: "testbank.nfa",
  binding: "ToAddress",
  maxHeaderLength: 1024,
  keyBits: 2048,
  parseSubject(subject) {
    const m = TESTBANK_DEBIT_SUBJECT.exec(subject);
    if (!m) return null;
    return { amount: m[1]!, last4: m[2]!, recipientLast4: m[3]!, name: m[4]!, sessionId: m[5]!, narration: m[6]! };
  },
};

export const TEMPLATES: BankTemplate[] = [TESTBANK_CREDIT, TESTBANK_DEBIT, GTBANK_CREDIT, OPAY_DEBIT];

/** The template whose subject this alert matches, or null. */
export function templateFor(subject: string): BankTemplate | null {
  return TEMPLATES.find((t) => t.parseSubject(subject) !== null) ?? null;
}

/** Naira text ("50,013.00") to kobo, with the same strictness as the circuit. */
export function nairaToKobo(amount: string): bigint {
  if (!/^[0-9]{1,3}(,[0-9]{3})*\.[0-9]{2}$/.test(amount)) throw new Error(`not a strict naira amount: ${amount}`);
  return BigInt(amount.replace(/[,.]/g, ""));
}

export function koboToNaira(kobo: bigint): string {
  const naira = kobo / 100n;
  const k = (kobo % 100n).toString().padStart(2, "0");
  return `${naira.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",")}.${k}`;
}
export * from "./names";
export * from "./gtbank";
export * from "./opay";
export * from "./subject-credit";
export * from "./zenith";
