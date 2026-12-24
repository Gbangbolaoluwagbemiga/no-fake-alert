/**
 * Test fixture: a fictional "LayoutPay" transfer alert with the same HTML rows as Opay's
 * "Transfer Successful" debit alert (docs/BANKS.md), signed with a throwaway 2048-bit test key
 * under a made-up domain. It is never an Opay email and can't pass the real registry, which
 * pins Opay's own key. Every value is fictional.
 */
import { createPrivateKey, generateKeyPairSync, sign } from "node:crypto";
import {
  OPAY_ACCOUNT_ROW, OPAY_ACCOUNT_TO_AMOUNT, OPAY_AMOUNT_TO_TXNO, OPAY_DATE_END, OPAY_DEBIT, OPAY_NAME_ROW, OPAY_SUBJECT_ENCODED, OPAY_TXNO_TO_DATE,
  type BankTemplate,
} from "@nofakealert/bank-templates";
import { bytesToBase64, dkimSignatures, parseMessage, relaxedBody, sha256FromState, SHA256_IV, signedHeaderString } from "@nofakealert/prover";

export const OPAY_LAYOUT_DOMAIN = "layoutpay.test";
export const OPAY_LAYOUT_TEMPLATE: BankTemplate = { ...OPAY_DEBIT, bankId: "LAYOUTPAY", dkimDomain: OPAY_LAYOUT_DOMAIN, fromDomain: OPAY_LAYOUT_DOMAIN };

export function opayLayoutKey() {
  const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  return { privateKeyPem: privateKey.export({ type: "pkcs8", format: "pem" }).toString(), publicKeyPem: publicKey.export({ type: "spki", format: "pem" }).toString() };
}

export interface OpayLayoutAlert {
  to: string;
  name: string;
  bank: string;
  account: string;
  /** As printed, e.g. "50,013.00". */
  amount: string;
  transactionNo: string;
  /** As printed, e.g. "Dec 24th, 2026 10:15:00" (Lagos time). */
  date: string;
  /** Bytes of footer after the rows; Opay's real footer is about 4,800. */
  footerBytes?: number;
  /** Extra rows planted before the real ones (attack tests). */
  before?: string;
  signedHeaders?: string;
}

const ROW_OPEN = ' <tr>\r\n <td class=3D"align_left black">\r\n <span style=3D"width: 150px; color: rgb=\r\na(0, 0, 0, 0.65); font-size: 14px; display: block; float: left;" class=3D"l=\r\n';
const VALUE_END = "</span></em>\r\n </td>\r\n </tr>\r\n";

/** The rows exactly as Opay lays them out, from the Name row to the Transaction Date row. */
export function opayRows(a: Pick<OpayLayoutAlert, "name" | "bank" | "account" | "amount" | "transactionNo" | "date">): string {
  return (
    ROW_OPEN + OPAY_NAME_ROW + a.name + VALUE_END + "\r\n" +
    ROW_OPEN + 'eft_span">Bank: </span>\r\n <em style=3D"color: rgba(0, 0, 0, 0.85)=\r\n; font-size: 14px; font-weight: 700; font-style: normal; float: left; min-w=\r\nidth: 300px;"class=3D"left_em"><span>' + a.bank + VALUE_END +
    ROW_OPEN + OPAY_ACCOUNT_ROW + a.account + OPAY_ACCOUNT_TO_AMOUNT + a.amount + OPAY_AMOUNT_TO_TXNO + a.transactionNo + OPAY_TXNO_TO_DATE + a.date + OPAY_DATE_END
  );
}

export function opayLayoutBody(a: OpayLayoutAlert): string {
  const footer = a.footerBytes ?? 4800;
  const filler = " <p>Thank you for choosing LayoutPay (a fictional bank used in tests).</p>\r\n";
  let foot = "";
  while (foot.length + filler.length <= footer - 20) foot += filler;
  foot += " <p>" + "x".repeat(Math.max(0, footer - foot.length - 23)) + "</p>\r\n</body></html>\r\n";
  return (
    "<html><body>\r\n <table>\r\n <tr><td>Dear ADA FICTIONAL PAYER,</td></tr>\r\n" +
    " <tr><td>Your transfer of =E2=82=A6" + a.amount + " is successful.</td></tr>\r\n" +
    (a.before ?? "") + opayRows(a) + foot
  );
}

/** A DKIM-signed (rsa-sha256, relaxed/relaxed) LayoutPay alert. Like Opay, Date isn't signed. */
export function signOpayLayoutAlert(a: OpayLayoutAlert, privateKeyPem: string): string {
  const headers = [
    `Subject: ${OPAY_SUBJECT_ENCODED}`,
    `From: LayoutPay <no-reply@${OPAY_LAYOUT_DOMAIN}>`,
    `To: ${a.to}`,
    "Date: Thu, 24 Dec 2026 12:36:40 +0000",
    "MIME-Version: 1.0",
    "Content-Type: text/html; charset=UTF-8",
    "Content-Transfer-Encoding: quoted-printable",
  ];
  const body = opayLayoutBody(a);
  const canon = relaxedBody(body);
  const bh = bytesToBase64(sha256FromState(SHA256_IV, new TextEncoder().encode(canon), canon.length));
  const h = a.signedHeaders ?? "content-transfer-encoding:content-type:mime-version:subject:from:to:from:to:subject";
  const dkimValue = `v=1; a=rsa-sha256; c=relaxed/relaxed; d=${OPAY_LAYOUT_DOMAIN}; s=nc2048; h=${h}; bh=${bh}; b=`;
  const unsigned = [`DKIM-Signature: ${dkimValue}`, ...headers].join("\r\n") + "\r\n\r\n" + body;
  const msg = parseMessage(unsigned);
  const { text } = signedHeaderString(msg, dkimSignatures(msg)[0]!);
  const b = sign("sha256", Buffer.from(text, "utf8"), createPrivateKey(privateKeyPem)).toString("base64");
  return [`DKIM-Signature: ${dkimValue}${b}`, ...headers].join("\r\n") + "\r\n\r\n" + body;
}
