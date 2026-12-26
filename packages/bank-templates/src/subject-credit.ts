/**
 * BETA credit templates: the signed Subject is fixed bank text around the amount. The layouts come
 * from published samples, not from a real alert we checked (docs/BANKS.md), so these are kept out
 * of TEMPLATES (Teller never acts on them) and no key of these banks is in nfa_registry.
 */
import type { BankTemplate } from "./index";

/** What a credit alert's Subject must be: `prefix` + amount + `suffix`, nothing else. */
export interface SubjectShape { prefix: string; suffix: string }

export interface SubjectCreditTemplate extends BankTemplate {
  subject: SubjectShape;
  beta: true;
}

/** "50,013.00" or "50013.00": both have one reading. The circuit's parser accepts the same two. */
const AMOUNT = /^(?:[0-9]{1,3}(?:,[0-9]{3})+|[0-9]{1,16})\.[0-9]{2}$/;

function template(bankId: string, circuit: string, domain: string, subject: SubjectShape, keyBits: 1024 | 2048): SubjectCreditTemplate {
  return {
    bankId, kind: "credit", circuit: `${circuit}_${keyBits}`, dkimDomain: domain, fromDomain: domain, binding: "ToAddress",
    maxHeaderLength: 1536, keyBits, subject, beta: true,
    parseSubject(s) {
      if (!s.startsWith(subject.prefix) || !s.endsWith(subject.suffix)) return null;
      const amount = s.slice(subject.prefix.length, s.length - subject.suffix.length);
      // The Subject names no account, sender or reference: the To: address and the unique amount identify the payment.
      return amount.length <= 20 && AMOUNT.test(amount) ? { amount, last4: "", name: "", narration: "" } : null;
    },
  };
}

export const ACCESS_SUBJECT: SubjectShape = { prefix: "AccessAlert Transaction Alert [Credit: ", suffix: " NGN]" };
/** Inferred from a published debit sample ("...ALERT[DEBIT:NGN53.75]"); no credit sample was found. */
export const ZENITH_SUBJECT: SubjectShape = { prefix: "ZENITH BANK TRANSACTION ALERT[CREDIT:NGN", suffix: "]" };

/** Which key signs these banks' alerts isn't known yet, and both publish 1024- and 2048-bit ones. */
export const accessCredit = (keyBits: 1024 | 2048) => template("ACCESS", "access_credit", "accessbankplc.com", ACCESS_SUBJECT, keyBits);
export const zenithCredit = (keyBits: 1024 | 2048) => template("ZENITH", "zenith_credit", "zenithbank.com", ZENITH_SUBJECT, keyBits);

export const isSubjectCredit = (t: BankTemplate): t is SubjectCreditTemplate => "subject" in t;
