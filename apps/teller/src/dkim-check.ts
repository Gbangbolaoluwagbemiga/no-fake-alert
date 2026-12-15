import { createPublicKey, verify } from "node:crypto";
import type { BankTemplate } from "@nofakealert/bank-templates";
import { dkimSignatures, parseMessage, signedHeaderString } from "@nofakealert/prover";

export type DkimCheck = { ok: true } | { ok: false; reason: string };

/**
 * Checks the bank's DKIM signature over the signed headers with plain RSA, before any
 * proving. A forged or edited alert is rejected in milliseconds and never reaches the
 * chain (it would fail there too: the circuit checks the same signature). This is only
 * a fast filter; the on-chain proof is what releases money.
 */
export function checkDkim(eml: string, template: BankTemplate, publicKeyPem: string): DkimCheck {
  let msg;
  try {
    msg = parseMessage(eml);
  } catch {
    return { ok: false, reason: "not an email" };
  }
  const sig = dkimSignatures(msg).find((s) => s.domain === template.dkimDomain);
  if (!sig) return { ok: false, reason: `no DKIM signature from ${template.dkimDomain}` };
  const b = sig.tags.get("b")?.replace(/\s+/g, "");
  if (!b) return { ok: false, reason: "empty DKIM signature" };
  try {
    const { text } = signedHeaderString(msg, sig);
    const good = verify("sha256", Buffer.from(text, "utf8"), createPublicKey(publicKeyPem), Buffer.from(b, "base64"));
    return good ? { ok: true } : { ok: false, reason: "DKIM signature does not match the content: the alert was edited or forged" };
  } catch (e) {
    return { ok: false, reason: `DKIM check failed: ${(e as Error).message}` };
  }
}
