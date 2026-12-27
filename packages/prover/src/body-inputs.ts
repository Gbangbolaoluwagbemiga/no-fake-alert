import { isSubjectCredit, type BankTemplate } from "@nofakealert/bank-templates";
import { base64ToBytes, bytesToBase64 } from "./bytes";
import { relaxedBody } from "./email/canonical";
import { dkimSignatures, signedHeaderString } from "./email/dkim";
import { parseMessage } from "./email/parse";
import { addressSeq, at, buildCreditInputs, lineSeq, pickBankSignature, tagSeq, type AlertFacts, type CreditCircuitInputs, type Seq } from "./inputs";
import { bytesToBigint, hex, toLimbs } from "./limbs";
import { keyLimbs } from "./pubkey";
import { SHA256_IV, sha256FromState, sha256Midstate } from "./sha256-state";
import { buildOpayDebitInputs, type OpayDebitCircuitInputs } from "./opay-inputs";
import { buildZenithCreditInputs, type ZenithCreditCircuitInputs } from "./zenith-inputs";
import { buildSubjectCreditInputs, type SubjectCreditCircuitInputs } from "./subject-inputs";

/** Inputs for a body-proof credit circuit (circuits/gtbank_credit). */
export interface BodyCreditCircuitInputs {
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
  date_field: Seq;
  date_has_weekday: boolean;
  date_day_len: number;
  body_state: number[];
  body_len: number;
  tail: number[];
  tail_len: number;
  credit_at: number;
  wrap_at: number;
  amount_at: number;
  amount_len: number;
  to_salt: string;
}

/**
 * Builds inputs for a bank whose amount is only in the signed body (GTBank). The body's
 * first whole blocks are hashed here; the circuit hashes the rest from the block before the
 * first field it reads. Nothing is sent anywhere: this runs where the email is.
 */
export function buildBodyCreditInputs(
  eml: string,
  template: BankTemplate,
  modulus: bigint,
  salts: { to: bigint },
): { inputs: BodyCreditCircuitInputs; facts: AlertFacts } {
  if (template.proof !== "body" || !template.parseBody || !template.maxBodyTail) throw new Error(`${template.bankId} is not a body-proof template`);
  const msg = parseMessage(eml);
  const sig = pickBankSignature(dkimSignatures(msg), template);
  if (sig.tags.get("l") !== undefined) throw new Error("DKIM l= tag present: not accepted");
  if (sig.tags.get("a") !== "rsa-sha256") throw new Error("DKIM algorithm must be rsa-sha256");
  if ((sig.tags.get("c") ?? "").replace(/\s/g, "") !== "relaxed/relaxed") throw new Error("this template expects c=relaxed/relaxed");
  const { text, lines } = signedHeaderString(msg, sig);

  const body = relaxedBody(msg.body);
  const bbytes = new TextEncoder().encode(body);
  if (bbytes.length !== body.length) throw new Error("non-ASCII bytes in the body are not supported yet");
  const bh = (sig.tags.get("bh") ?? "").replace(/\s/g, "");
  if (bytesToBase64(sha256FromState(SHA256_IV, bbytes, bbytes.length)) !== bh) {
    throw new Error("the body doesn't match the bank's signed body hash (was the email forwarded or re-saved? download the original message)");
  }
  const fields = template.parseBody(body);
  if (!fields) throw new Error(`not a ${template.bankId} ${template.kind} alert`);
  if (fields.kind !== template.kind) throw new Error(`this is a ${fields.kind} alert; the template proves ${template.kind}`);

  const tailStart = Math.floor(fields.creditAt / 64) * 64;
  const tail = bbytes.slice(tailStart);
  if (tail.length > template.maxBodyTail) throw new Error(`body tail is ${tail.length} bytes; the circuit allows ${template.maxBodyTail}`);
  const state = sha256Midstate(bbytes.slice(0, tailStart));
  // Self-check before spending time on a proof: the circuit computes exactly this.
  if (bytesToBase64(sha256FromState(state, tail, bbytes.length)) !== bh) throw new Error("internal: body midstate check failed");

  const hdr = bodyHeaderInputs(text, lines, template, modulus, sig.tags.get("b") ?? "");
  const inputs: BodyCreditCircuitInputs = {
    ...hdr.inputs,
    body_state: state,
    body_len: bbytes.length,
    tail: [...tail, ...new Array(template.maxBodyTail - tail.length).fill(0)],
    tail_len: tail.length,
    credit_at: fields.creditAt - tailStart,
    wrap_at: fields.wrapAt,
    amount_at: fields.amountAt - tailStart,
    amount_len: fields.amountNaira.length,
    to_salt: hex(salts.to),
  };
  const facts: AlertFacts = {
    amountKobo: BigInt(fields.amountNaira) * 100n,
    last4: fields.last4,
    senderName: "",
    narration: "",
    toAddress: at(text, hdr.inputs.to_address).toLowerCase(),
    fromAddress: at(text, hdr.inputs.from_address).toLowerCase(),
    date: hdr.date,
    dkimDomain: sig.domain,
    selector: sig.selector,
    kind: fields.kind,
  };
  return { inputs, facts };
}

type HeaderInputs = Omit<BodyCreditCircuitInputs, "body_state" | "body_len" | "tail" | "tail_len" | "credit_at" | "wrap_at" | "amount_at" | "amount_len" | "to_salt">;

/**
 * The header half of a body proof's inputs: signed header bytes, key and signature limbs, and
 * where each signed field sits. Exported so tests can pair it with deliberately bad bodies.
 */
export function bodyHeaderInputs(text: string, lines: string[], template: BankTemplate, modulus: bigint, b64Signature: string): { inputs: HeaderInputs; date: string } {
  const hbytes = new TextEncoder().encode(text);
  if (hbytes.length !== text.length) throw new Error("non-ASCII bytes in signed headers are not supported yet");
  if (hbytes.length > template.maxHeaderLength) throw new Error(`signed headers are ${hbytes.length} bytes; template allows ${template.maxHeaderLength}`);
  const dkim_field: Seq = { index: text.length - lines[lines.length - 1]!.length, length: lines[lines.length - 1]!.length };
  const from_field = lineSeq(lines, "from");
  const to_field = lineSeq(lines, "to");
  const subject_field = lineSeq(lines, "subject");
  const date_field = lineSeq(lines, "date");
  if (!template.parseSubject(at(text, subject_field).slice("subject:".length))) throw new Error("subject does not match the template");
  const date = at(text, date_field).slice("date:".length);
  const dm = /^(?:[A-Z][a-z]{2}, )?([0-9]{1,2}) /.exec(date);
  if (!dm) throw new Error("unsupported Date format");

  const k = keyLimbs(modulus);
  if (k.bits !== template.keyBits) throw new Error(`key is ${k.bits}-bit; template expects ${template.keyBits}`);
  const sigBytes = base64ToBytes(b64Signature);
  const from_address = addressSeq(text, from_field, "from:".length);
  const to_address = addressSeq(text, to_field, "to:".length);

  return {
    date,
    inputs: {
      header: { storage: [...hbytes, ...new Array(template.maxHeaderLength - hbytes.length).fill(0)], len: hbytes.length },
      modulus: k.modulus.map(hex),
      redc: k.redc.map(hex),
      signature: toLimbs(bytesToBigint(sigBytes), k.modulus.length).map(hex),
      dkim_field,
      d_value: tagSeq(text, dkim_field, "d"),
      a_value: tagSeq(text, dkim_field, "a"),
      c_value: tagSeq(text, dkim_field, "c"),
      bh_value: tagSeq(text, dkim_field, "bh"),
      from_field,
      from_address,
      to_field,
      to_address,
      subject_field,
      date_field,
      date_has_weekday: /^[A-Z][a-z]{2}, /.test(date),
      date_day_len: dm[1]!.length,
    },
  };
}

/**
 * Inputs for any supported template: header-only templates (TestBank, credit and debit) or
 * body-proof templates (GTBank and Zenith credit, Opay debit). Callers pass the result to the template's circuit.
 */
export function buildAlertInputs(
  eml: string,
  template: BankTemplate,
  modulus: bigint,
  salts: { to: bigint; name: bigint },
): { inputs: CreditCircuitInputs | BodyCreditCircuitInputs | OpayDebitCircuitInputs | SubjectCreditCircuitInputs | ZenithCreditCircuitInputs; facts: AlertFacts } {
  if (isSubjectCredit(template)) return buildSubjectCreditInputs(eml, template, modulus, { to: salts.to });
  if (template.circuit === "zenith_credit") return buildZenithCreditInputs(eml, template, modulus, { to: salts.to });
  if (template.circuit === "opay_debit") return buildOpayDebitInputs(eml, modulus, salts, template);
  return template.proof === "body"
    ? buildBodyCreditInputs(eml, template, modulus, { to: salts.to })
    : buildCreditInputs(eml, template, modulus, salts);
}
