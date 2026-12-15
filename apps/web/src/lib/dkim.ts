"use client";

import { base64ToBytes, dkimSignatures, parseMessage, signedHeaderString } from "@nofakealert/prover/browser";

/** Verifies a TestBank alert's DKIM signature with WebCrypto, entirely in the browser. */
export async function verifyDkimInBrowser(eml: string, pem: string): Promise<{ ok: boolean; reason: string; signedHeaders: string[] }> {
  try {
    const msg = parseMessage(eml);
    const sig = dkimSignatures(msg).find((s) => s.domain === "alerts.testbank.nfa");
    if (!sig) return { ok: false, reason: "No DKIM signature from alerts.testbank.nfa", signedHeaders: [] };
    const { text } = signedHeaderString(msg, sig);
    const der = base64ToBytes(pem.replace(/-----[^-]+-----/g, ""));
    const key = await crypto.subtle.importKey("spki", der as BufferSource, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
    const ok = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, base64ToBytes(sig.tags.get("b") ?? "") as BufferSource, new TextEncoder().encode(text));
    return { ok, reason: ok ? "Signature matches every signed header." : "Signature does not match: the email was edited after the bank signed it.", signedHeaders: sig.signedHeaderNames };
  } catch (e) {
    return { ok: false, reason: (e as Error).message, signedHeaders: [] };
  }
}
