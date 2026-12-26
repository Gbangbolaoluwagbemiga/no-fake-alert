/**
 * GTBank "GeNS" Transaction Notification (Gate 0 passed 2026-12-22, docs/BANKS.md).
 *
 * GTBank's Subject is always "Transaction Notification", so the kind and the amount come
 * from the signed HTML body (quoted-printable, relaxed canonicalisation): a body proof.
 * These literals are the exact canonical template bytes the circuit checks
 * (circuits/gtbank_credit); a test keeps the two copies identical.
 */
import type { BankTemplate, BodyFields } from "./index";

export const GTBANK_SUBJECT = "Transaction Notification";
/** The bank's fixed sentence, without the soft line break its mailer puts somewhere inside. */
export const GTBANK_CREDIT_SENTENCE = "We wish to inform you that a CREDIT transaction occurred on your account with us.";
/** From the end of that sentence to the masked account digits. */
export const GTBANK_SENTENCE_TO_ACCOUNT = "\r\n </td>\r\n </tr>\r\n <tr>\r\n <td colspan=3D\"10\">\r\n &nbsp;\r\n </td>\r\n </tr>\r\n <tr>\r\n <td colspan=3D\"10\">\r\n The details of this transaction are shown below:\r\n </td>\r\n </tr>\r\n <tr>\r\n <td colspan=3D\"10\"></td>\r\n </tr>\r\n <tr>\r\n <td colspan=3D\"10\">\r\n <h4>\r\n <u>Transaction Notification</u>\r\n </h4>\r\n </td>\r\n </tr>\r\n <tr>\r\n <td>\r\n <table width=3D\"1520px\" border=3D\"0\">\r\n <tr>\r\n <td width=3D\"130\">\r\n Account Number\r\n </td>\r\n <td width=3D\"10\">\r\n :\r\n </td>\r\n <td colspan=3D\"8\" width=3D\"549\">\r\n ******";
/**
 * The CREDIT sentence to the masked account digits, with the soft break before the sentence's
 * byte `wrapAt`. GTBank's older alerts break before "on" (57), newer ones before "your" (60).
 */
export function gtbankCreditToAccount(wrapAt: number): string {
  return GTBANK_CREDIT_SENTENCE.slice(0, wrapAt) + "=\r\n" + GTBANK_CREDIT_SENTENCE.slice(wrapAt) + GTBANK_SENTENCE_TO_ACCOUNT;
}
export const GTBANK_CREDIT_TO_ACCOUNT = gtbankCreditToAccount(GTBANK_CREDIT_SENTENCE.indexOf("on your"));
/** The Amount row up to its value ("NGN&nbsp;"). */
export const GTBANK_AMOUNT_ROW = "<td width=3D\"130\">\r\n Amount\r\n </td>\r\n <td>\r\n :\r\n </td>\r\n <td colspan=3D\"8\">\r\n NGN&nbsp;";
export const GTBANK_CELL_END = "\r\n </td>";
export const GTBANK_AMOUNT_LABEL = "\r\n Amount\r\n";
/** The circuit's bounds (circuits/gtbank_credit/src/main.nr). */
export const GTBANK_CREDIT_MAX_OFFSET = 2048;
export const GTBANK_MAX_TAIL = 4096;

function count(h: string, lit: string): number {
  let n = 0;
  for (let i = h.indexOf(lit); i !== -1; i = h.indexOf(lit, i + 1)) n++;
  return n;
}

/** The first CREDIT sentence in the body, wherever its one soft line break falls. */
function findCredit(body: string): { creditAt: number; wrapAt: number } | null {
  let first: { creditAt: number; wrapAt: number } | null = null;
  for (let wrapAt = 1; wrapAt < GTBANK_CREDIT_SENTENCE.length; wrapAt++) {
    const creditAt = body.indexOf(gtbankCreditToAccount(wrapAt));
    if (creditAt !== -1 && (!first || creditAt < first.creditAt)) first = { creditAt, wrapAt };
  }
  return first;
}

/**
 * Finds the fields the circuit reads, with the circuit's rules, so a body that the circuit
 * would reject is refused here with a readable reason instead of a failed proof.
 */
export function parseGtbankCreditBody(body: string): BodyFields | null {
  const credit = findCredit(body);
  if (!credit) return null;
  const { creditAt, wrapAt } = credit;
  if (creditAt >= GTBANK_CREDIT_MAX_OFFSET) throw new Error("the CREDIT sentence is later in the body than GTBank's template puts it");
  const accountAt = creditAt + GTBANK_CREDIT_TO_ACCOUNT.length;
  const last4 = body.slice(accountAt, accountAt + 4);
  if (!/^[0-9]{4}$/.test(last4) || !body.startsWith(GTBANK_CELL_END, accountAt + 4)) throw new Error("masked account isn't in GTBank's format");
  if (count(body.slice(creditAt), GTBANK_AMOUNT_LABEL) !== 1) throw new Error("the Amount row must appear exactly once");
  const amountAt = body.indexOf(GTBANK_AMOUNT_ROW, accountAt);
  if (amountAt === -1) throw new Error("Amount row isn't in GTBank's format");
  const valueAt = amountAt + GTBANK_AMOUNT_ROW.length;
  const end = body.indexOf(GTBANK_CELL_END, valueAt);
  const amount = body.slice(valueAt, end);
  if (!/^[1-9][0-9]{0,9}$/.test(amount)) throw new Error(`amount isn't whole naira digits (kobo amounts are not supported for GTBank yet)`);
  return { kind: "credit", amountNaira: amount, last4, creditAt, wrapAt, amountAt };
}

/** GTBank credit alert: body proof, ToAddress binding, 1024-bit key (weaker; docs/BANKS.md). */
export const GTBANK_CREDIT: BankTemplate = {
  bankId: "GTBANK",
  kind: "credit",
  circuit: "gtbank_credit",
  dkimDomain: "gtbank.com",
  fromDomain: "gtbank.com",
  binding: "ToAddress",
  maxHeaderLength: 1536,
  keyBits: 1024,
  proof: "body",
  maxBodyTail: GTBANK_MAX_TAIL,
  // The Subject only identifies the alert; every field comes from the body.
  parseSubject: (subject) => (subject === GTBANK_SUBJECT ? { amount: "", last4: "", name: "", narration: "" } : null),
  parseBody: parseGtbankCreditBody,
};
