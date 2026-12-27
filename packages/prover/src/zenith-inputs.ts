import { nairaToKobo, parseZenithBody, type BankTemplate } from "@nofakealert/bank-templates";
import { base64ToBytes, bytesToBase64 } from "./bytes";
import { relaxedBody } from "./email/canonical";
import { dkimSignatures, signedHeaderString } from "./email/dkim";
import { parseMessage } from "./email/parse";
import { addressSeq, at, lineSeq, pickBankSignature, tagSeq, type AlertFacts, type Seq } from "./inputs";
import { bytesToBigint, hex, toLimbs } from "./limbs";
import { keyLimbs } from "./pubkey";
import { SHA256_IV, sha256FromState, sha256Midstate } from "./sha256-state";

/** Inputs for circuits/zenith_credit. There is no To: field, because Zenith doesn't sign it. */
export interface ZenithCreditCircuitInputs {
  header: { storage: number[]; len: number };
  modulus: string[];
  redc: string[];
  signature: string[];
  dkim_field: Seq;
  d_value: Seq;
  a_value: Seq;
  c_value: Seq;
  bh_value: Seq;
  from_field: Seq;
  from_address: Seq;
  subject_field: Seq;
  date_field: Seq;
  date_has_weekday: boolean;
  date_day_len: number;
  amount_len: number;
  body_state: number[];
  body_len: number;
  tail: number[];
  tail_len: number;
  holder_at: number;
  name_len: number;
  to_salt: string;
}

/**
 * Builds inputs for a Zenith credit alert. `salts.to` salts the hash of the account holder
 * (`commitments.accountHolder`), which stands where other banks have the address hash.
 */
export function buildZenithCreditInputs(eml: string, template: BankTemplate, modulus: bigint, salts: { to: bigint }): { inputs: ZenithCreditCircuitInputs; facts: AlertFacts } {
  const msg = parseMessage(eml);
  const sig = pickBankSignature(dkimSignatures(msg), template);
  if (sig.tags.get("l") !== undefined) throw new Error("DKIM l= tag present: not accepted");
  if (sig.tags.get("a") !== "rsa-sha256") throw new Error("DKIM algorithm must be rsa-sha256");
  if (sig.tags.get("c") !== "relaxed/relaxed") throw new Error("this template expects c=relaxed/relaxed");
  const { text, lines } = signedHeaderString(msg, sig);
  const hbytes = new TextEncoder().encode(text);
  if (hbytes.length !== text.length) throw new Error("non-ASCII bytes in signed headers are not supported yet");
  if (hbytes.length > template.maxHeaderLength) throw new Error(`signed headers are ${hbytes.length} bytes; template allows ${template.maxHeaderLength}`);
  const dkim_field: Seq = { index: text.length - lines[lines.length - 1]!.length, length: lines[lines.length - 1]!.length };
  const from_field = lineSeq(lines, "from");
  const subject_field = lineSeq(lines, "subject");
  const date_field = lineSeq(lines, "date");
  const from_address = addressSeq(text, from_field, "from:".length);
  const fromAddress = at(text, from_address).toLowerCase();
  if (template.sender && !fromAddress.startsWith(template.sender)) throw new Error("not from the mailbox Zenith sends alerts from");
  const subject = template.parseSubject(at(text, subject_field).slice("subject:".length));
  if (!subject) throw new Error("subject does not match the template");
  const date = at(text, date_field).slice("date:".length);
  const dm = /^(?:[A-Z][a-z]{2}, )?([0-9]{1,2}) /.exec(date);
  if (!dm) throw new Error("unsupported Date format");

  const body = relaxedBody(msg.body);
  const bbytes = new TextEncoder().encode(body);
  if (bbytes.length !== body.length) throw new Error("non-ASCII bytes in the body are not supported yet");
  const bh = (sig.tags.get("bh") ?? "").replace(/\s/g, "");
  if (bytesToBase64(sha256FromState(SHA256_IV, bbytes, bbytes.length)) !== bh) {
    throw new Error("the body doesn't match the bank's signed body hash (was the email forwarded or re-saved? download the original message)");
  }
  const holder = parseZenithBody(body);
  const tailStart = Math.floor(holder.at / 64) * 64;
  const tail = bbytes.slice(tailStart);
  if (tail.length > template.maxBodyTail!) throw new Error(`body tail is ${tail.length} bytes; the circuit allows ${template.maxBodyTail}`);

  const k = keyLimbs(modulus);
  if (k.bits !== template.keyBits) throw new Error(`key is ${k.bits}-bit; template expects ${template.keyBits}`);
  const inputs: ZenithCreditCircuitInputs = {
    header: { storage: [...hbytes, ...new Array(template.maxHeaderLength - hbytes.length).fill(0)], len: hbytes.length },
    modulus: k.modulus.map(hex),
    redc: k.redc.map(hex),
    signature: toLimbs(bytesToBigint(base64ToBytes(sig.tags.get("b") ?? "")), k.modulus.length).map(hex),
    dkim_field,
    d_value: tagSeq(text, dkim_field, "d"),
    a_value: tagSeq(text, dkim_field, "a"),
    c_value: tagSeq(text, dkim_field, "c"),
    bh_value: tagSeq(text, dkim_field, "bh"),
    from_field,
    from_address,
    subject_field,
    date_field,
    date_has_weekday: /^[A-Z][a-z]{2}, /.test(date),
    date_day_len: dm[1]!.length,
    amount_len: subject.amount.length,
    body_state: sha256Midstate(bbytes.slice(0, tailStart)),
    body_len: bbytes.length,
    tail: [...tail, ...new Array(template.maxBodyTail! - tail.length).fill(0)],
    tail_len: tail.length,
    holder_at: holder.at - tailStart,
    name_len: holder.name.length,
    to_salt: hex(salts.to),
  };
  const facts: AlertFacts = {
    // The Subject may print thousands without separators; both forms have one reading.
    amountKobo: nairaToKobo(subject.amount.includes(",") ? subject.amount : subject.amount.replace(/\B(?=(\d{3})+\.)/g, ",")),
    last4: "",
    senderName: "",
    narration: "",
    toAddress: "",
    fromAddress,
    date,
    dkimDomain: sig.domain,
    selector: sig.selector,
    kind: "credit",
  };
  return { inputs, facts };
}
