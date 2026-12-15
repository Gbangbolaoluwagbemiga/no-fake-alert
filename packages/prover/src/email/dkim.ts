import { relaxedHeader } from "./canonical.js";
import type { ParsedMessage, RawHeader } from "./parse.js";

/**
 * Shared email-service signing domains. A signature by one of these proves the service
 * sent the email, not the bank (it signs for every customer), so it is never accepted (T27).
 */
export const SHARED_PROVIDER_DOMAINS = [
  "amazonses.com",
  "sendgrid.net",
  "sendgrid.info",
  "mailgun.org",
  "mailchimpapp.net",
  "mcsv.net",
  "mandrillapp.com",
  "sparkpostmail.com",
  "mtasv.net",
  "postmarkapp.com",
  "zoho.com",
  "onmicrosoft.com",
  "google.com",
  "gappssmtp.com",
];

export function isSharedProviderDomain(domain: string): boolean {
  const d = domain.toLowerCase();
  return SHARED_PROVIDER_DOMAINS.some((p) => d === p || d.endsWith("." + p));
}

/** Parses a DKIM tag list ("v=1; a=rsa-sha256; ...") into a map. Values keep internal text; whitespace is stripped from b= and bh=. */
export function parseTags(value: string): Map<string, string> {
  const tags = new Map<string, string>();
  for (const part of value.replace(/\r\n(?=[ \t])/g, "").split(";")) {
    const eq = part.indexOf("=");
    if (eq === -1) continue;
    const name = part.slice(0, eq).trim();
    let v = part.slice(eq + 1).trim();
    if (name === "b" || name === "bh" || name === "p") v = v.replace(/\s+/g, "");
    if (name) tags.set(name, v);
  }
  return tags;
}

export interface DkimSignature {
  header: RawHeader;
  tags: Map<string, string>;
  domain: string;
  selector: string;
  signedHeaderNames: string[];
}

export function dkimSignatures(msg: ParsedMessage): DkimSignature[] {
  return msg.headers
    .filter((h) => h.name === "dkim-signature")
    .map((header) => {
      const tags = parseTags(header.raw.slice(header.raw.indexOf(":") + 1));
      return {
        header,
        tags,
        domain: (tags.get("d") ?? "").toLowerCase(),
        selector: tags.get("s") ?? "",
        signedHeaderNames: (tags.get("h") ?? "").split(":").map((n) => n.trim().toLowerCase()).filter(Boolean),
      };
    });
}

/** The DKIM-Signature header with its b= value deleted, as it is fed to the signature. */
export function withEmptySignature(h: RawHeader): RawHeader {
  return { name: h.name, raw: h.raw.replace(/(^|;)([ \t\r\n]*b[ \t\r\n]*=)[^;]*/, "$1$2") };
}

/**
 * The exact bytes a relaxed/* DKIM signature covers: each header named in h= (bottom-most
 * unused instance first, as RFC 6376 section 5.4.2 says), canonicalised and CRLF-terminated,
 * then the DKIM-Signature header itself with an empty b= and no trailing CRLF.
 */
export function signedHeaderString(msg: ParsedMessage, sig: DkimSignature): { text: string; lines: string[] } {
  const c = sig.tags.get("c") ?? "simple/simple";
  if (!c.startsWith("relaxed")) throw new Error(`header canonicalization "${c}" is not supported (need relaxed)`);
  const used = new Set<RawHeader>();
  const lines: string[] = [];
  for (const name of sig.signedHeaderNames) {
    const candidates = msg.headers.filter((h) => h.name === name && !used.has(h) && h !== sig.header);
    const pick = candidates[candidates.length - 1];
    if (!pick) continue; // a listed header that is absent signs as the null string
    used.add(pick);
    lines.push(relaxedHeader(pick));
  }
  lines.push(relaxedHeader(withEmptySignature(sig.header)));
  return { text: lines.slice(0, -1).map((l) => l + "\r\n").join("") + lines[lines.length - 1], lines };
}
