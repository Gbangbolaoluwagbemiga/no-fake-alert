/**
 * Test fixture: a fictional "LayoutBank" alert with the same HTML structure as GTBank's
 * Transaction Notification (docs/BANKS.md), signed with a throwaway 1024-bit test key under
 * a made-up domain. It is never a GTBank email and can't pass the real registry, which pins
 * GTBank's own key. Values are fictional.
 */
import { createPrivateKey, generateKeyPairSync, sign } from "node:crypto";
import { GTBANK_AMOUNT_ROW, GTBANK_CELL_END, GTBANK_CREDIT, GTBANK_CREDIT_TO_ACCOUNT, gtbankCreditToAccount, type BankTemplate } from "@nofakealert/bank-templates";
import { dkimSignatures, parseMessage, relaxedBody, sha256FromState, SHA256_IV, signedHeaderString, bytesToBase64 } from "@nofakealert/prover";

export const LAYOUT_DOMAIN = "layoutbank.test";
export const LAYOUT_TEMPLATE: BankTemplate = { ...GTBANK_CREDIT, bankId: "LAYOUTBANK", dkimDomain: LAYOUT_DOMAIN, fromDomain: LAYOUT_DOMAIN };

export function layoutKey() {
  const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 1024 });
  return { privateKeyPem: privateKey.export({ type: "pkcs8", format: "pem" }).toString(), publicKeyPem: publicKey.export({ type: "spki", format: "pem" }).toString() };
}

export interface LayoutAlert {
  to: string;
  amountNaira: string;
  last4: string;
  description?: string;
  remarks?: string;
  date?: string;
  /** Replaces "CREDIT" in the fixed sentence (to build a debit-shaped alert). */
  kindWord?: string;
  /** Moves the soft line break inside the fixed sentence (GTBank's mailers differ). */
  wrapAt?: number;
  /** Extra bank-side bytes before the CREDIT sentence (pushes it later in the body). */
  preamblePad?: number;
  signedHeaders?: string;
}

const row = (label: string, value: string, labelAttrs = ' width=3D"130"') =>
  ` <tr>\r\n <td${labelAttrs}>\r\n ${label}\r\n </td>\r\n <td>\r\n :\r\n </td>\r\n <td colspan=3D"8">\r\n ${value}\r\n </td>\r\n </tr>\r\n`;

export function layoutBody(a: LayoutAlert): string {
  const pad = " <!-- " + "x".repeat(Math.max(0, (a.preamblePad ?? 0) - 11)) + " -->\r\n";
  const preamble =
    "<html>\r\n<body>\r\n" + (a.preamblePad ? pad : "") +
    ' <table width=3D"100%">\r\n' +
    " <tr>\r\n <td>\r\n Dear ADA FICTIONAL CUSTOMER\r\n </td>\r\n </tr>\r\n" +
    " <tr>\r\n <td>\r\n <u>LayoutBank electronic Notification Service</u>\r\n </td>\r\n </tr>\r\n" +
    ' <tr>\r\n <td colspan=3D"10">\r\n ';
  const sentence = a.wrapAt === undefined ? GTBANK_CREDIT_TO_ACCOUNT : gtbankCreditToAccount(a.wrapAt);
  const fixed = a.kindWord ? sentence.replace("CREDIT", a.kindWord) : sentence;
  return (
    preamble + fixed + a.last4 + GTBANK_CELL_END + "\r\n </tr>\r\n" +
    row("Transaction Location", "205") +
    row("Description", `=20\r\n ${a.description ?? "000000000000000000000000000000-ADA FICTIONAL SENDER"}\r\n =20`, ' width=3D"130" height=3D"19"') +
    " <tr>\r\n " + GTBANK_AMOUNT_ROW + a.amountNaira + GTBANK_CELL_END + "\r\n </tr>\r\n" +
    row("Value Date", "2026-12-24") +
    row("Remarks", a.remarks ?? "FICTIONAL REMARKS") +
    row("Time of Transaction", "5:45:50 PM") +
    " </table>\r\n </td>\r\n </tr>\r\n </table>\r\n" +
    " <p>Thank you for choosing LayoutBank (a fictional bank used in tests).</p>\r\n</body>\r\n</html>\r\n"
  );
}

/** A DKIM-signed (rsa-sha256, relaxed/relaxed) LayoutBank alert. */
export function signLayoutAlert(a: LayoutAlert, privateKeyPem: string): string {
  const headers = [
    `From: LayoutBank GeNS <GeNS@${LAYOUT_DOMAIN}>`,
    `To: ${a.to}`,
    "Subject: Transaction Notification",
    `Date: ${a.date ?? "Thu, 24 Dec 2026 16:45:50 +0000"}`,
    `Message-ID: <fixture-${a.amountNaira}@${LAYOUT_DOMAIN}>`,
    "MIME-Version: 1.0",
    "Content-Type: text/html; charset=us-ascii",
    "Content-Transfer-Encoding: quoted-printable",
  ];
  const body = layoutBody(a);
  const bh = bytesToBase64(sha256FromState(SHA256_IV, new TextEncoder().encode(relaxedBody(body)), relaxedBody(body).length));
  const h = a.signedHeaders ?? "from:to:subject:message-id:content-transfer-encoding:date:mime-version:content-type";
  const dkimValue = `v=1; a=rsa-sha256; c=relaxed/relaxed; d=${LAYOUT_DOMAIN}; s=mail4; h=${h}; bh=${bh}; b=`;
  const unsigned = [`DKIM-Signature: ${dkimValue}`, ...headers].join("\r\n") + "\r\n\r\n" + body;
  const msg = parseMessage(unsigned);
  const { text } = signedHeaderString(msg, dkimSignatures(msg)[0]!);
  const b = sign("sha256", Buffer.from(text, "utf8"), createPrivateKey(privateKeyPem)).toString("base64");
  return [`DKIM-Signature: ${dkimValue}${b}`, ...headers].join("\r\n") + "\r\n\r\n" + body;
}
