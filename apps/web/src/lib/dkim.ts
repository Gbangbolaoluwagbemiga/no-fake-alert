"use client";

import { base64ToBytes, bytesToBase64, dkimSignatures, parseMessage, publicKeyDer, relaxedBody, signedHeaderString, simpleBody } from "@nofakealert/prover/browser";

/**
 * Verifies a bank alert's DKIM signature with WebCrypto, entirely in the browser: the signature
 * from `domain` (the bank's own d=, never a shared provider's) over the signed headers, and the
 * body against the signed body hash (bh=). Banks like GTBank put the amount in the body, so an
 * edited body must read as forged here too, not only in the circuit. `pem` may also be a DKIM TXT record.
 */
export async function verifyDkimInBrowser(eml: string, pem: string, domain: string): Promise<{ ok: boolean; reason: string; signedHeaders: string[] }> {
  try {
    const msg = parseMessage(eml);
    const sig = dkimSignatures(msg).find((s) => s.domain === domain);
    if (!sig) return { ok: false, reason: `No DKIM signature from ${domain}`, signedHeaders: [] };
    const { text } = signedHeaderString(msg, sig);
    const der = publicKeyDer(pem);
    const key = await crypto.subtle.importKey("spki", der as BufferSource, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
    const headersOk = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, base64ToBytes(sig.tags.get("b") ?? "") as BufferSource, new TextEncoder().encode(text));
    if (!headersOk) return { ok: false, reason: "Signature does not match: the email was edited after the bank signed it.", signedHeaders: sig.signedHeaderNames };
    if (sig.tags.get("l") !== undefined) return { ok: false, reason: "The signature covers only part of the body (l=), so text could have been added. Not accepted.", signedHeaders: sig.signedHeaderNames };
    const bodyCanon = ((sig.tags.get("c") ?? "simple/simple").replace(/\s/g, "").split("/")[1] ?? "simple") === "relaxed" ? relaxedBody(msg.body) : simpleBody(msg.body);
    const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(bodyCanon)));
    if (bytesToBase64(digest) !== (sig.tags.get("bh") ?? "").replace(/\s/g, "")) {
      return { ok: false, reason: "The body doesn't match the bank's signed body hash: it was edited, or the email was forwarded or re-saved. Download the original message.", signedHeaders: sig.signedHeaderNames };
    }
    return { ok: true, reason: "Signature matches every signed header and the body.", signedHeaders: sig.signedHeaderNames };
  } catch (e) {
    return { ok: false, reason: (e as Error).message, signedHeaders: [] };
  }
}
