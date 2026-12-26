import { base64ToBytes } from "./bytes";
import type { BankTemplate } from "@nofakealert/bank-templates";
import { nairaToKobo } from "@nofakealert/bank-templates";
import { dkimSignatures, isSharedProviderDomain, signedHeaderString, type DkimSignature } from "./email/dkim";
import { parseMessage } from "./email/parse";
import { bytesToBigint, hex, toLimbs } from "./limbs";
import { keyLimbs } from "./pubkey";

export interface Seq {
  index: number;
  length: number;
}

/** Inputs for a header-only credit circuit, ready for noir_js (`InputMap`) or Prover.toml. */
export interface CreditCircuitInputs {
  header: { storage: number[]; len: number };
  modulus: string[];
  redc: string[];
  signature: string[];
  dkim_field: Seq;
  d_value: Seq;
  a_value: Seq;
  c_value: Seq;
  from_field: Seq;
  from_address: Seq;
  to_field: Seq;
  to_address: Seq;
  subject_field: Seq;
  date_field: Seq;
  date_has_weekday: boolean;
  date_day_len: number;
  amount_len: number;
  name_len: number;
  to_salt: string;
  name_salt: string;
}

/** What the proof will say, computed off-circuit so callers can match deals before proving. */
export interface AlertFacts {
  amountKobo: bigint;
  last4: string;
  senderName: string;
  narration: string;
  toAddress: string;
  fromAddress: string;
  date: string;
  dkimDomain: string;
  selector: string;
  kind: "credit" | "debit";
  /** Debit only. */
  recipientLast4?: string;
  /** Debit only, when the alert shows it: hashed with the deal's name salt (T31). */
  recipientName?: string;
  /** Debit only: stays off-chain except as a hash; the payer shows it to the arbiter. */
  sessionId?: string;
}

/**
 * Picks the DKIM signature to prove: the one whose d= is the template's bank domain.
 * Shared-provider signatures (amazonses.com, sendgrid.net, ...) are never used (T27),
 * even if the template were misconfigured to name one.
 */
export function pickBankSignature(sigs: DkimSignature[], template: BankTemplate): DkimSignature {
  if (isSharedProviderDomain(template.dkimDomain)) throw new Error("template names a shared email-service domain");
  const sig = sigs.find((s) => s.domain === template.dkimDomain.toLowerCase());
  if (!sig) throw new Error(`no DKIM signature from ${template.dkimDomain}`);
  return sig;
}

export function lineSeq(lines: string[], name: string): Seq {
  let offset = 0;
  let found: Seq | undefined;
  for (const line of lines) {
    if (line.startsWith(name + ":")) {
      if (found) throw new Error(`"${name}" is signed more than once`);
      found = { index: offset, length: line.length };
    }
    offset += line.length + 2;
  }
  if (!found) throw new Error(`"${name}" is not a signed header`);
  return found;
}

export function tagSeq(text: string, dkim: Seq, tag: string): Seq {
  const line = text.slice(dkim.index, dkim.index + dkim.length);
  const valueStart = "dkim-signature:".length;
  let pos = valueStart;
  for (const part of line.slice(valueStart).split(";")) {
    const lead = part.length - part.trimStart().length;
    const eq = part.indexOf("=");
    if (eq !== -1 && part.slice(lead, eq) === tag) {
      return { index: dkim.index + pos + eq + 1, length: part.length - eq - 1 };
    }
    pos += part.length + 1;
  }
  throw new Error(`DKIM tag ${tag}= missing`);
}

export function addressSeq(text: string, field: Seq, nameLen: number): Seq {
  const value = text.slice(field.index + nameLen, field.index + field.length);
  const start = field.index + nameLen;
  if (value.endsWith(">")) {
    const lt = value.lastIndexOf("<");
    return { index: start + lt + 1, length: value.length - lt - 2 };
  }
  return { index: start, length: value.length };
}

export const at = (text: string, s: Seq) => text.slice(s.index, s.index + s.length);

/**
 * Builds the circuit inputs for a credit alert. Throws with a clear message if the email
 * isn't this template's alert, so nothing is proved that would fail on-chain anyway.
 */
export function buildCreditInputs(
  eml: string,
  template: BankTemplate,
  modulus: bigint,
  salts: { to: bigint; name: bigint },
  toKobo: (printed: string) => bigint = nairaToKobo,
): { inputs: CreditCircuitInputs; facts: AlertFacts } {
  const msg = parseMessage(eml);
  const sig = pickBankSignature(dkimSignatures(msg), template);
  if (sig.tags.get("l") !== undefined) throw new Error("DKIM l= tag present: not accepted");
  if (sig.tags.get("a") !== "rsa-sha256") throw new Error("DKIM algorithm must be rsa-sha256");
  const { text, lines } = signedHeaderString(msg, sig);
  const bytes = new TextEncoder().encode(text);
  if (bytes.length !== text.length) throw new Error("non-ASCII bytes in signed headers are not supported yet");
  if (bytes.length > template.maxHeaderLength) throw new Error(`signed headers are ${bytes.length} bytes; template allows ${template.maxHeaderLength}`);

  const dkim_field: Seq = { index: text.length - lines[lines.length - 1]!.length, length: lines[lines.length - 1]!.length };
  const from_field = lineSeq(lines, "from");
  const to_field = lineSeq(lines, "to");
  const subject_field = lineSeq(lines, "subject");
  const date_field = lineSeq(lines, "date");
  const subject = at(text, subject_field).slice("subject:".length);
  const fields = template.parseSubject(subject);
  if (!fields) throw new Error("subject does not match the template");
  const date = at(text, date_field).slice("date:".length);
  const dm = /^(?:[A-Z][a-z]{2}, )?([0-9]{1,2}) /.exec(date);
  if (!dm) throw new Error("unsupported Date format");

  const k = keyLimbs(modulus);
  if (k.bits !== template.keyBits) throw new Error(`key is ${k.bits}-bit; template expects ${template.keyBits}`);
  const sigBytes = base64ToBytes(sig.tags.get("b") ?? "");
  const limbCount = k.modulus.length;
  const from_address = addressSeq(text, from_field, "from:".length);
  const to_address = addressSeq(text, to_field, "to:".length);

  const inputs: CreditCircuitInputs = {
    header: { storage: [...bytes, ...new Array(template.maxHeaderLength - bytes.length).fill(0)], len: bytes.length },
    modulus: k.modulus.map(hex),
    redc: k.redc.map(hex),
    signature: toLimbs(bytesToBigint(sigBytes), limbCount).map(hex),
    dkim_field,
    d_value: tagSeq(text, dkim_field, "d"),
    a_value: tagSeq(text, dkim_field, "a"),
    c_value: tagSeq(text, dkim_field, "c"),
    from_field,
    from_address,
    to_field,
    to_address,
    subject_field,
    date_field,
    date_has_weekday: /^[A-Z][a-z]{2}, /.test(date),
    date_day_len: dm[1]!.length,
    amount_len: fields.amount.length,
    name_len: fields.name.length,
    to_salt: hex(salts.to),
    name_salt: hex(salts.name),
  };
  const facts: AlertFacts = {
    amountKobo: toKobo(fields.amount),
    last4: fields.last4,
    senderName: fields.name,
    narration: fields.narration,
    toAddress: at(text, to_address).toLowerCase(),
    fromAddress: at(text, from_address).toLowerCase(),
    date,
    dkimDomain: sig.domain,
    selector: sig.selector,
    kind: template.kind,
    ...(fields.recipientLast4 ? { recipientLast4: fields.recipientLast4 } : {}),
    ...(fields.sessionId ? { sessionId: fields.sessionId } : {}),
  };
  return { inputs, facts };
}


