/**
 * Opay "Transfer Successful" debit alert (Gate 0 passed 2026-12-24, docs/BANKS.md).
 *
 * Opay's Subject is always the encoded word for "Transfer Successful", and Opay does not sign
 * the Date header, so every fact (recipient, amount, transaction number, time) is read from
 * the signed HTML body: a body proof. These literals are the exact canonical template bytes
 * the circuit checks (circuits/opay_debit); a test keeps the two copies identical.
 */
import type { BankTemplate } from "./index";

/** The Subject exactly as Opay signs it (RFC 2047 base64 of "Transfer Successful"). */
export const OPAY_SUBJECT_ENCODED = "=?UTF-8?B?VHJhbnNmZXIgU3VjY2Vzc2Z1bA==?=";
export const OPAY_SUBJECT = "Transfer Successful";
export const OPAY_NAME_ROW = "eft_span\">Name: </span>\r\n <em style=3D\"color: rgba(0, 0, 0, 0.85)=\r\n; font-size: 14px; font-weight: 700; font-style: normal; float: left; min-w=\r\nidth: 300px;\" class=3D\"left_em\"><span>";
export const OPAY_ACCOUNT_ROW = "eft_span\">Account Number: </span>\r\n <em style=3D\"color: rgba(0, 0, 0, 0.85)=\r\n; font-size: 14px; font-weight: 700; font-style: normal; float: left; min-w=\r\nidth: 300px;\" class=3D\"left_em\"><span>";
export const OPAY_ACCOUNT_TO_AMOUNT = "</span></em>\r\n </td>\r\n </tr>\r\n=20=20=20=20=20=20=20=20=20=20=20=20=20=20=20=20=20=20=20=20=20=20=20=20=20=\r\n=20=20\r\n <tr>\r\n <td class=3D\"align_left black\">\r\n <span style=3D\"width: 150px; color: rgb=\r\na(0, 0, 0, 0.65); font-size: 14px; display: block; float: left;\" class=3D\"l=\r\neft_span\">Amount: </span>\r\n <em style=3D\"color: rgba(0, 0, 0, 0.85)=\r\n; font-size: 14px; font-weight: 700; font-style: normal; float: left; min-w=\r\nidth: 300px;\" class=3D\"left_em\"><span>=E2=82=A6";
export const OPAY_AMOUNT_TO_TXNO = "</span></em>\r\n </td>\r\n </tr>\r\n <tr>\r\n <td class=3D\"align_left black\">\r\n <span style=3D\"width: 150px; color: rgb=\r\na(0, 0, 0, 0.65); font-size: 14px; display: block; float: left;\" class=3D\"l=\r\neft_span\">Transaction No.: </span>\r\n <em style=3D\"color: rgba(0, 0, 0, 0.85)=\r\n; font-size: 14px; font-weight: 700; font-style: normal; float: left; min-w=\r\nidth: 300px;\" class=3D\"left_em\"><span>";
export const OPAY_TXNO_TO_DATE = "</span></em>\r\n </td>\r\n </tr>\r\n <tr>\r\n <td class=3D\"align_left black\">\r\n <span style=3D\"width: 150px; color: rgb=\r\na(0, 0, 0, 0.65); font-size: 14px; display: block; float: left;\" class=3D\"l=\r\neft_span\">Transaction Date: </span>\r\n <em style=3D\"color: rgba(0, 0, 0, 0.85)=\r\n; font-size: 14px; font-weight: 700; font-style: normal; float: left; min-w=\r\nidth: 300px;\" class=3D\"left_em\"><span>";
export const OPAY_DATE_END = "</span></em>\r\n </td>\r\n </tr>\r\n";
/** The circuit's bounds (circuits/opay_debit/src/main.nr). */
export const OPAY_MAX_TAIL = 8192;
export const OPAY_MAX_NAME = 37;
export const OPAY_FOOTER_MIN = 4300;
export const OPAY_FOOTER_MAX = 5400;
export const OPAY_NAME_GAP_MIN = 540;
export const OPAY_NAME_GAP_MAX = 660;
/** Opay prints Lagos time with no zone; Nigeria has no daylight saving. */
const LAGOS_OFFSET_SECS = 3600;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** What the Opay debit circuit reads, with byte offsets into the canonical body. */
export interface OpayDebitFields {
  kind: "debit";
  /** As printed after the naira sign, e.g. "1,000.00". */
  amount: string;
  recipientAccount: string;
  recipientName: string;
  /** Opay's transaction number: output only as a hash, revealed to an arbiter (T15). */
  transactionNo: string;
  /** As printed, e.g. "Dec 24th, 2026 10:15:00" (Lagos time). */
  date: string;
  timestamp: number;
  nameAt: number;
  accountAt: number;
}

/** "Dec 24th, 2026 10:15:00" (Lagos time) to unix seconds, with the circuit's rules. */
export function parseOpayDate(s: string): number {
  const m = /^([A-Z][a-z]{2}) ([0-9]{1,2})[a-z]{2}, ([0-9]{4}) ([0-9]{2}):([0-9]{2}):([0-9]{2})$/.exec(s);
  if (!m) throw new Error(`Opay date isn't in Opay's format: ${s}`);
  const month = MONTHS.indexOf(m[1]!);
  if (month < 0) throw new Error(`unknown month in ${s}`);
  return Date.UTC(+m[3]!, month, +m[2]!, +m[4]!, +m[5]!, +m[6]!) / 1000 - LAGOS_OFFSET_SECS;
}

const valueAfter = (body: string, at: number, end: string) => body.slice(at, body.indexOf(end, at));

/**
 * Finds the rows the circuit reads, with the circuit's rules, so an alert the circuit would
 * reject is refused here with a readable reason instead of a failed proof.
 */
export function parseOpayDebitBody(body: string): OpayDebitFields | null {
  const accountAt = body.lastIndexOf(OPAY_ACCOUNT_ROW);
  if (accountAt === -1) return null;
  let p = accountAt + OPAY_ACCOUNT_ROW.length;
  const recipientAccount = body.slice(p, p + 10);
  if (!/^[0-9]{10}$/.test(recipientAccount)) throw new Error("the recipient's account number isn't 10 digits");
  p += 10;
  if (!body.startsWith(OPAY_ACCOUNT_TO_AMOUNT, p)) throw new Error("the Amount row isn't in Opay's format");
  p += OPAY_ACCOUNT_TO_AMOUNT.length;
  const amount = valueAfter(body, p, "</span>");
  if (!/^[0-9]{1,3}(,[0-9]{3})*\.[0-9]{2}$/.test(amount)) throw new Error(`the amount isn't in Opay's format`);
  p += amount.length;
  if (!body.startsWith(OPAY_AMOUNT_TO_TXNO, p)) throw new Error("the Transaction No. row isn't in Opay's format");
  p += OPAY_AMOUNT_TO_TXNO.length;
  const transactionNo = valueAfter(body, p, "</span>");
  if (!/^[0-9]{10,32}$/.test(transactionNo)) throw new Error("the transaction number isn't 10 to 32 digits");
  p += transactionNo.length;
  if (!body.startsWith(OPAY_TXNO_TO_DATE, p)) throw new Error("the Transaction Date row isn't in Opay's format");
  p += OPAY_TXNO_TO_DATE.length;
  const date = valueAfter(body, p, "</span>");
  const timestamp = parseOpayDate(date);
  p += date.length;
  if (!body.startsWith(OPAY_DATE_END, p)) throw new Error("the Transaction Date row isn't in Opay's format");
  const afterRows = body.length - p;
  if (afterRows < OPAY_FOOTER_MIN || afterRows > OPAY_FOOTER_MAX) throw new Error("the transfer rows aren't where Opay puts them");

  const nameAt = body.lastIndexOf(OPAY_NAME_ROW, accountAt);
  if (nameAt === -1) throw new Error("the recipient's Name row is missing");
  const nameValueAt = nameAt + OPAY_NAME_ROW.length;
  const m = /^[A-Z .'-]+/.exec(body.slice(nameValueAt, nameValueAt + OPAY_MAX_NAME + 1));
  const recipientName = m ? m[0] : "";
  if (recipientName.length < 2 || recipientName.length > OPAY_MAX_NAME) throw new Error(`the recipient's name must be 2 to ${OPAY_MAX_NAME} letters`);
  const nameEnd = nameValueAt + recipientName.length;
  if (!(body.startsWith("<", nameEnd) || body.startsWith("=\r\n<", nameEnd))) throw new Error("the recipient's name isn't in Opay's format");
  const gap = accountAt - nameEnd;
  if (gap < OPAY_NAME_GAP_MIN || gap > OPAY_NAME_GAP_MAX) throw new Error("the Name row isn't where Opay puts it");
  return { kind: "debit", amount, recipientAccount, recipientName, transactionNo, date, timestamp, nameAt, accountAt };
}

/** Opay debit alert: body proof, recipient shown in the signed body (T31), 2048-bit key. */
export const OPAY_DEBIT: BankTemplate = {
  bankId: "OPAY",
  kind: "debit",
  circuit: "opay_debit",
  dkimDomain: "opay-nigeria.com",
  fromDomain: "opay-nigeria.com",
  binding: "BodyAccount",
  maxHeaderLength: 1536,
  keyBits: 2048,
  proof: "body",
  maxBodyTail: OPAY_MAX_TAIL,
  // The Subject only identifies the alert; every field comes from the body.
  parseSubject: (subject) =>
    subject === OPAY_SUBJECT_ENCODED || subject === OPAY_SUBJECT ? { amount: "", last4: "", name: "", narration: "" } : null,
};
