/**
 * Zenith Bank credit alert, checked against a real one on 2026-12-27 (docs/BANKS.md, D-049).
 *
 * The signed Subject carries the kind and the amount. Zenith doesn't sign To: and masks the account
 * as 123****789, so the recipient is identified by what the signed body does show: the account
 * holder's name and those 6 digits. The literals are the exact canonical bytes the circuit checks
 * (circuits/zenith_credit); a test keeps the two copies identical.
 */
import type { BankTemplate } from "./index";

export const ZENITH_SUBJECT = { prefix: "ZENITH BANK TRANSACTION ALERT[CREDIT:NGN", suffix: "]" } as const;
export const ZENITH_SENDER = "ebusinessgroup@";
export const ZENITH_GREETING = "<p>Dear <strong>";
export const ZENITH_NAME_TO_ACCOUNT = "</strong>,</p>\r\n<p>Please see below details of the transaction on your account:</p>\r\n<!-- Transaction Details Table -->\r\n<table class=3D\"transaction-table\" cellpadding=3D\"0\" cellspacing=3D\"0\" widt=\r\nh=3D\"100%\" style=3D\"border:1px solid #ccc; border-radius:20px; overflow:hid=\r\nden; border-collapse:separate; table-layout:fixed;\">\r\n<tbody>\r\n<tr style=3D\"background-color:#FCFCFC;\">\r\n<td width=3D\"30%\" style=3D\"padding:8px 8px 8px 18px; font-weight:bold;\">Acc=\r\nount Number</td>\r\n<td width=3D\"70%\" style=3D\"padding:8px 8px 8px 18px;\">";
export const ZENITH_CELL_END = "</td>\r\n";
/** The circuit's bounds. */
export const ZENITH_MAX_TAIL = 7168;
export const ZENITH_MAX_NAME = 46;
export const ZENITH_HOLDER_MAX_OFFSET = 2048;

const AMOUNT = /^(?:[0-9]{1,3}(?:,[0-9]{3})+|[0-9]{1,16})\.[0-9]{2}$/;

/** Who a Zenith alert says was credited, with the greeting's offset into the canonical body. */
export interface ZenithHolder { at: number; name: string; first3: string; last3: string }

/** Finds the account holder with the circuit's rules, so a bad alert is refused here with a readable reason. */
export function parseZenithBody(body: string): ZenithHolder {
  const at = body.indexOf(ZENITH_GREETING);
  if (at === -1 || at >= ZENITH_HOLDER_MAX_OFFSET) throw new Error("the greeting isn't where Zenith puts it");
  const nameAt = at + ZENITH_GREETING.length;
  const name = body.slice(nameAt, body.indexOf("<", nameAt));
  if (name.length < 2 || name.length > ZENITH_MAX_NAME || !/^[ -;?-~]+$/.test(name)) throw new Error(`the account holder's name must be 2 to ${ZENITH_MAX_NAME} characters on one line`);
  const chainAt = nameAt + name.length;
  if (!body.startsWith(ZENITH_NAME_TO_ACCOUNT, chainAt)) throw new Error("the text before the account number isn't in Zenith's format");
  const m = /^([0-9]{3})\*{4}([0-9]{3})<\/td>\r\n/.exec(body.slice(chainAt + ZENITH_NAME_TO_ACCOUNT.length, chainAt + ZENITH_NAME_TO_ACCOUNT.length + 17));
  if (!m) throw new Error("the account number isn't in Zenith's format");
  return { at, name, first3: m[1]!, last3: m[2]! };
}

/** Kept out of TEMPLATES: Teller can't act on it yet, because its deals commit to an inbox, not a holder. */
export const ZENITH_CREDIT: BankTemplate = {
  bankId: "ZENITH",
  kind: "credit",
  circuit: "zenith_credit",
  dkimDomain: "zenithbank.com",
  fromDomain: "zenithbank.com",
  binding: "BodyHolder",
  sender: ZENITH_SENDER,
  maxHeaderLength: 1536,
  keyBits: 2048,
  proof: "body",
  maxBodyTail: ZENITH_MAX_TAIL,
  parseSubject(s) {
    if (!s.startsWith(ZENITH_SUBJECT.prefix) || !s.endsWith(ZENITH_SUBJECT.suffix)) return null;
    const amount = s.slice(ZENITH_SUBJECT.prefix.length, s.length - ZENITH_SUBJECT.suffix.length);
    return amount.length <= 20 && AMOUNT.test(amount) ? { amount, last4: "", name: "", narration: "" } : null;
  },
};
