import { createHash, createPrivateKey, randomBytes, sign } from "node:crypto";
import { koboToNaira } from "@nofakealert/bank-templates";
import { parseMessage, relaxedBody, relaxedHeader, signedHeaderString, dkimSignatures } from "@nofakealert/prover";

export const TESTBANK_DOMAIN = "testbank.nfa";
export const TESTBANK_DKIM_DOMAIN = "alerts.testbank.nfa";
export const TESTBANK_FROM = `TestBank Alerts <alerts@${TESTBANK_DOMAIN}>`;

export interface CreditAlert {
  /** The account holder's alert address (the merchant, for buy deals). */
  to: string;
  amountKobo: bigint;
  /** Last 4 digits of the credited account. */
  last4: string;
  /** Payer's name as the bank prints it (uppercase). */
  senderName: string;
  /** What the payer typed as narration, e.g. the deal reference. */
  narration: string;
  date?: Date;
}

export interface SigningKey {
  privateKeyPem: string;
  selector: string;
}

/** RFC 5322 date in Lagos time (+0100), the way Nigerian banks stamp alerts. */
export function rfc5322Date(d: Date): string {
  const lagos = new Date(d.getTime() + 3600_000);
  const days = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const p = (n: number) => n.toString().padStart(2, "0");
  return `${days[lagos.getUTCDay()]}, ${p(lagos.getUTCDate())} ${months[lagos.getUTCMonth()]} ${lagos.getUTCFullYear()} ${p(lagos.getUTCHours())}:${p(lagos.getUTCMinutes())}:${p(lagos.getUTCSeconds())} +0100`;
}

export function creditSubject(a: CreditAlert): string {
  if (!/^[0-9]{4}$/.test(a.last4)) throw new Error("last4 must be 4 digits");
  if (!/^[A-Z .'-]{2,64}$/.test(a.senderName)) throw new Error("sender name must be 2-64 uppercase letters, spaces, . ' -");
  if (/[\r\n]/.test(a.narration)) throw new Error("narration can't contain line breaks");
  return `TestBank Credit: NGN ${koboToNaira(a.amountKobo)} to ****${a.last4} from ${a.senderName}; narr: ${a.narration}`;
}

export interface DebitAlert {
  /** The payer's alert address (debit alerts go to the account holder who paid). */
  to: string;
  amountKobo: bigint;
  /** Last 4 digits of the payer's own account. */
  last4: string;
  /** Who was paid: last 4 digits and name as the bank prints them (T31). */
  recipientLast4: string;
  recipientName: string;
  /** 30-digit NIBSS-style session ID. Random if omitted. */
  sessionId?: string;
  narration: string;
  date?: Date;
}

export function debitSubject(a: DebitAlert & { sessionId: string }): string {
  if (!/^[0-9]{4}$/.test(a.last4) || !/^[0-9]{4}$/.test(a.recipientLast4)) throw new Error("last4 values must be 4 digits");
  if (!/^[A-Z .'-]{2,64}$/.test(a.recipientName)) throw new Error("recipient name must be 2-64 uppercase letters, spaces, . ' -");
  if (!/^[0-9]{30}$/.test(a.sessionId)) throw new Error("session id must be 30 digits");
  if (/[\r\n]/.test(a.narration)) throw new Error("narration can't contain line breaks");
  return `TestBank Debit: NGN ${koboToNaira(a.amountKobo)} from ****${a.last4} to ****${a.recipientLast4} (${a.recipientName}); sess: ${a.sessionId}; narr: ${a.narration}`;
}

/** A random 30-digit session ID in NIBSS style (bank code, date, serial). */
export function randomSessionId(): string {
  return Array.from(randomBytes(30), (b) => String(b % 10)).join("");
}

/**
 * DKIM-signs (rsa-sha256, relaxed/relaxed) a TESTBANK email with the given subject and body.
 * The signature is real: anything that verifies DKIM accepts it against the TESTBANK key,
 * and editing one byte of a signed header breaks it.
 */
function signAlert(to: string, subject: string, bodyLines: string[], date: Date, key: SigningKey): string {
  const headers = [
    `From: ${TESTBANK_FROM}`,
    `To: ${to}`,
    `Subject: ${subject}`,
    `Date: ${rfc5322Date(date)}`,
    `Message-ID: <${randomBytes(12).toString("hex")}@${TESTBANK_DKIM_DOMAIN}>`,
    "MIME-Version: 1.0",
    "Content-Type: text/plain; charset=utf-8",
  ];
  const body = ["Dear Customer,", "", "TestBank Electronic Notification Service", "", ...bodyLines, "",
    "TestBank is a fictional bank used to test No Fake Alert. It holds no real money.", ""].join("\r\n");
  const bh = createHash("sha256").update(relaxedBody(body)).digest("base64");
  const t = Math.floor(date.getTime() / 1000);
  const dkimValue = `v=1; a=rsa-sha256; c=relaxed/relaxed; d=${TESTBANK_DKIM_DOMAIN}; s=${key.selector}; t=${t}; h=from:to:subject:date:message-id:mime-version:content-type; bh=${bh}; b=`;
  const unsigned = [`DKIM-Signature: ${dkimValue}`, ...headers].join("\r\n") + "\r\n\r\n" + body;
  const msg = parseMessage(unsigned);
  const sig = dkimSignatures(msg)[0]!;
  const { text } = signedHeaderString(msg, sig);
  const b = sign("sha256", Buffer.from(text, "utf8"), createPrivateKey(key.privateKeyPem)).toString("base64");
  return [`DKIM-Signature: ${dkimValue}${b}`, ...headers].join("\r\n") + "\r\n\r\n" + body;
}

/** A DKIM-signed TESTBANK credit alert (money received). */
export function signCreditAlert(a: CreditAlert, key: SigningKey): string {
  return signAlert(a.to, creditSubject(a), [
    `Credit of NGN ${koboToNaira(a.amountKobo)} to account ****${a.last4}.`,
    `From: ${a.senderName}`,
    `Narration: ${a.narration}`,
  ], a.date ?? new Date(), key);
}

/** A DKIM-signed TESTBANK debit alert (money sent), for payer protection. */
export function signDebitAlert(a: DebitAlert, key: SigningKey): { eml: string; sessionId: string } {
  const sessionId = a.sessionId ?? randomSessionId();
  const eml = signAlert(a.to, debitSubject({ ...a, sessionId }), [
    `Debit of NGN ${koboToNaira(a.amountKobo)} from account ****${a.last4}.`,
    `To: ${a.recipientName} ****${a.recipientLast4}`,
    `Session ID: ${sessionId}`,
    `Narration: ${a.narration}`,
  ], a.date ?? new Date(), key);
  return { eml, sessionId };
}

export { relaxedHeader };

/**
 * Edits one digit of the amount in the signed Subject, the way a fraudster edits a real
 * alert. The DKIM signature no longer matches, so no proof can be made from it (T3).
 */
export function tamperAmount(eml: string): string {
  return eml.replace(/(Subject: TestBank (?:Credit|Debit): NGN [0-9,]*?)([0-9])(\.[0-9]{2})/, (_m, a: string, d: string, c: string) => `${a}${(Number(d) + 7) % 10}${c}`);
}
