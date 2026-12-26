/**
 * Test fixture: fictional alerts with the Subject layouts published for Access and Zenith Bank,
 * signed with a throwaway key under a made-up domain. Never a real bank's email: the real
 * domains aren't used, and the registry would refuse the key.
 */
import { createHash, createPrivateKey, generateKeyPairSync, sign } from "node:crypto";
import type { SubjectCreditTemplate } from "@nofakealert/bank-templates";
import { dkimSignatures, parseMessage, relaxedBody, signedHeaderString } from "@nofakealert/prover";

export const SUBJECT_DOMAIN = "subjectbank.test";
export const subjectBankTemplate = (t: SubjectCreditTemplate): SubjectCreditTemplate => ({ ...t, dkimDomain: SUBJECT_DOMAIN, fromDomain: SUBJECT_DOMAIN });

export function subjectBankKey(bits: 1024 | 2048) {
  const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: bits });
  return { privateKeyPem: privateKey.export({ type: "pkcs8", format: "pem" }).toString(), publicKeyPem: publicKey.export({ type: "spki", format: "pem" }).toString() };
}

export interface SubjectAlert {
  to: string;
  subject: string;
  date?: string;
  /** DKIM d= (default: the fictional bank's domain). */
  signer?: string;
  from?: string;
  signedHeaders?: string;
  /** Extra DKIM tag, e.g. "l=10; ". */
  extraTag?: string;
  /** Extra header lines, e.g. a second Subject. */
  extraHeaders?: string[];
}

export function signSubjectAlert(a: SubjectAlert, privateKeyPem: string): string {
  const headers = [
    `From: SubjectBank <${a.from ?? `no_reply@${SUBJECT_DOMAIN}`}>`,
    `To: ${a.to}`,
    `Subject: ${a.subject}`,
    `Date: ${a.date ?? "Sat, 26 Dec 2026 10:15:00 +0100"}`,
    `Message-ID: <fixture@${SUBJECT_DOMAIN}>`,
    "MIME-Version: 1.0",
    "Content-Type: text/plain; charset=us-ascii",
    ...(a.extraHeaders ?? []),
  ];
  const body = "SubjectBank is a fictional bank used in tests. It holds no real money.\r\n";
  const bh = createHash("sha256").update(relaxedBody(body)).digest("base64");
  const dkim = `v=1; a=rsa-sha256; c=relaxed/relaxed; d=${a.signer ?? SUBJECT_DOMAIN}; s=test; ${a.extraTag ?? ""}h=${a.signedHeaders ?? "from:to:subject:date:message-id:mime-version:content-type"}; bh=${bh}; b=`;
  const msg = parseMessage([`DKIM-Signature: ${dkim}`, ...headers].join("\r\n") + "\r\n\r\n" + body);
  const { text } = signedHeaderString(msg, dkimSignatures(msg)[0]!);
  const b = sign("sha256", Buffer.from(text, "utf8"), createPrivateKey(privateKeyPem)).toString("base64");
  return [`DKIM-Signature: ${dkim}${b}`, ...headers].join("\r\n") + "\r\n\r\n" + body;
}
