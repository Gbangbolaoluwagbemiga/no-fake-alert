import { OPAY_DEBIT, parseOpayDebitBody, type BankTemplate } from "@nofakealert/bank-templates";
import { base64ToBytes, bytesToBase64 } from "./bytes";
import { relaxedBody } from "./email/canonical";
import { dkimSignatures, signedHeaderString } from "./email/dkim";
import { parseMessage } from "./email/parse";
import { addressSeq, at, lineSeq, pickBankSignature, tagSeq, type AlertFacts, type Seq } from "./inputs";
import { bytesToBigint, hex, toLimbs } from "./limbs";
import { keyLimbs } from "./pubkey";
import { SHA256_IV, sha256FromState, sha256Midstate } from "./sha256-state";

/** Inputs for circuits/opay_debit. */
export interface OpayDebitCircuitInputs {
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
  to_field: Seq;
  to_address: Seq;
  subject_field: Seq;
  body_state: number[];
  body_len: number;
  tail: number[];
  tail_len: number;
  name_at: number;
  name_len: number;
  account_at: number;
  amount_len: number;
  txno_len: number;
  date_len: number;
  to_salt: string;
  name_salt: string;
}

/**
 * Builds inputs for an Opay debit alert: the payer's proof that they sent the deal's amount
 * to the merchant's account (claim_paid). Runs where the email is; nothing is sent anywhere.
 * `template` defaults to Opay's; tests pass a look-alike signed with a throwaway key.
 */
export function buildOpayDebitInputs(
  eml: string,
  modulus: bigint,
  salts: { to: bigint; name: bigint },
  template: BankTemplate = OPAY_DEBIT,
): { inputs: OpayDebitCircuitInputs; facts: AlertFacts } {
  const msg = parseMessage(eml);
  const sig = pickBankSignature(dkimSignatures(msg), template);
  if (sig.tags.get("l") !== undefined) throw new Error("DKIM l= tag present: not accepted");
  if (sig.tags.get("a") !== "rsa-sha256") throw new Error("DKIM algorithm must be rsa-sha256");
  if ((sig.tags.get("c") ?? "").replace(/\s/g, "") !== "relaxed/relaxed") throw new Error("this template expects c=relaxed/relaxed");
  const { text, lines } = signedHeaderString(msg, sig);
  const hbytes = new TextEncoder().encode(text);
  if (hbytes.length !== text.length) throw new Error("non-ASCII bytes in signed headers are not supported yet");
  if (hbytes.length > template.maxHeaderLength) throw new Error(`signed headers are ${hbytes.length} bytes; template allows ${template.maxHeaderLength}`);
  const dkim_field: Seq = { index: text.length - lines[lines.length - 1]!.length, length: lines[lines.length - 1]!.length };
  const from_field = lineSeq(lines, "from");
  const to_field = lineSeq(lines, "to");
  const subject_field = lineSeq(lines, "subject");
  if (!template.parseSubject(at(text, subject_field).slice("subject:".length))) throw new Error("not an Opay transfer alert (subject)");

  const body = relaxedBody(msg.body);
  const bbytes = new TextEncoder().encode(body);
  if (bbytes.length !== body.length) throw new Error("non-ASCII bytes in the body are not supported yet");
  const bh = (sig.tags.get("bh") ?? "").replace(/\s/g, "");
  if (bytesToBase64(sha256FromState(SHA256_IV, bbytes, bbytes.length)) !== bh) {
    throw new Error("the body doesn't match the bank's signed body hash (was the email forwarded or re-saved? download the original message)");
  }
  const f = parseOpayDebitBody(body);
  if (!f) throw new Error("not an Opay transfer alert (body)");

  const tailStart = Math.floor(f.nameAt / 64) * 64;
  const tail = bbytes.slice(tailStart);
  if (tail.length > template.maxBodyTail!) throw new Error(`body tail is ${tail.length} bytes; the circuit allows ${template.maxBodyTail}`);
  const state = sha256Midstate(bbytes.slice(0, tailStart));
  if (bytesToBase64(sha256FromState(state, tail, bbytes.length)) !== bh) throw new Error("internal: body midstate check failed");

  const k = keyLimbs(modulus);
  if (k.bits !== template.keyBits) throw new Error(`key is ${k.bits}-bit; template expects ${template.keyBits}`);
  const inputs: OpayDebitCircuitInputs = {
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
    from_address: addressSeq(text, from_field, "from:".length),
    to_field,
    to_address: addressSeq(text, to_field, "to:".length),
    subject_field,
    body_state: state,
    body_len: bbytes.length,
    tail: [...tail, ...new Array(template.maxBodyTail! - tail.length).fill(0)],
    tail_len: tail.length,
    name_at: f.nameAt - tailStart,
    name_len: f.recipientName.length,
    account_at: f.accountAt - tailStart,
    amount_len: f.amount.length,
    txno_len: f.transactionNo.length,
    date_len: f.date.length,
    to_salt: hex(salts.to),
    name_salt: hex(salts.name),
  };
  const facts: AlertFacts = {
    amountKobo: BigInt(f.amount.replace(/[,.]/g, "")),
    last4: "",
    senderName: "",
    narration: "",
    toAddress: at(text, inputs.to_address).toLowerCase(),
    fromAddress: at(text, inputs.from_address).toLowerCase(),
    date: new Date(f.timestamp * 1000).toUTCString(),
    dkimDomain: sig.domain,
    selector: sig.selector,
    kind: "debit",
    recipientLast4: f.recipientAccount.slice(6),
    recipientName: f.recipientName,
    sessionId: f.transactionNo,
  };
  return { inputs, facts };
}
