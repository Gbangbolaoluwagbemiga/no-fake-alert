/**
 * Test fixture: a fictional "HolderBank" alert with the same Subject and HTML structure as Zenith's
 * credit alert (docs/BANKS.md), signed with a throwaway key under a made-up domain. It is never a
 * Zenith email, every value is fictional, and the real registry refuses the key.
 */
import { createHash, createPrivateKey, sign } from "node:crypto";
import { ZENITH_CREDIT, ZENITH_GREETING, ZENITH_NAME_TO_ACCOUNT, ZENITH_SUBJECT, type BankTemplate } from "@nofakealert/bank-templates";
import { dkimSignatures, parseMessage, relaxedBody, signedHeaderString } from "@nofakealert/prover";

export const HOLDER_DOMAIN = "holderbank.test";
export const HOLDER_TEMPLATE: BankTemplate = { ...ZENITH_CREDIT, bankId: "HOLDERBANK", dkimDomain: HOLDER_DOMAIN, fromDomain: HOLDER_DOMAIN };

export interface HolderAlert {
  /** As printed, e.g. "50,013.00". */
  amount?: string;
  subject?: string;
  name?: string;
  /** Masked account as printed. */
  account?: string;
  /** Sender-written text in the Description row. */
  description?: string;
  /** Extra bank-side bytes before the greeting. */
  preamblePad?: number;
  from?: string;
  signer?: string;
  signedHeaders?: string;
  extraTag?: string;
  extraHeaders?: string[];
}

const row = (label: string, value: string) => `<tr>\r\n<td>${label}</td>\r\n<td>${value}</td>\r\n</tr>\r\n`;

export function signHolderAlert(a: HolderAlert, privateKeyPem: string): string {
  const amount = a.amount ?? "50,013.00";
  const body =
    `<html>\r\n<body>\r\n<!-- ${"x".repeat(a.preamblePad ?? 1500)} -->\r\n` +
    `${ZENITH_GREETING}${a.name ?? "ADA FICTIONAL CUSTOMER"}${ZENITH_NAME_TO_ACCOUNT}${a.account ?? "012****789"}</td>\r\n</tr>\r\n` +
    row("Amount", amount) + row("Description", a.description ?? "CIP CR/BAYO FICTIONAL SENDER/P2P order") + row("Transaction Type", "CREDIT") +
    `</tbody>\r\n</table>\r\n<p>${"HolderBank is a fictional bank used in tests. ".repeat(80)}</p>\r\n</body>\r\n</html>\r\n`;
  const headers = [
    `From: HolderBank <${a.from ?? `ebusinessgroup@${HOLDER_DOMAIN}`}>`,
    "Date: Sat, 26 Dec 2026 10:15:00 +0100",
    `Subject: ${a.subject ?? `${ZENITH_SUBJECT.prefix}${amount}${ZENITH_SUBJECT.suffix}`}`,
    `Message-ID: <fixture@${HOLDER_DOMAIN}>`,
    "To: merchant@example.com",
    "MIME-Version: 1.0",
    'Content-Type: text/html; charset="utf-8"',
    "Content-Transfer-Encoding: quoted-printable",
    ...(a.extraHeaders ?? []),
  ];
  const bh = createHash("sha256").update(relaxedBody(body)).digest("base64");
  const dkim = `v=1; a=rsa-sha256; c=relaxed/relaxed; d=${a.signer ?? HOLDER_DOMAIN}; s=test; ${a.extraTag ?? ""}h=${a.signedHeaders ?? "From:Date:Subject:Message-ID:Content-Type:MIME-Version"}; bh=${bh}; b=`;
  const msg = parseMessage([`DKIM-Signature: ${dkim}`, ...headers].join("\r\n") + "\r\n\r\n" + body);
  const { text } = signedHeaderString(msg, dkimSignatures(msg)[0]!);
  const b = sign("sha256", Buffer.from(text, "utf8"), createPrivateKey(privateKeyPem)).toString("base64");
  return [`DKIM-Signature: ${dkim}${b}`, ...headers].join("\r\n") + "\r\n\r\n" + body;
}
