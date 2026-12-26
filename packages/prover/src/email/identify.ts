import { GTBANK_SUBJECT, OPAY_SUBJECT } from "@nofakealert/bank-templates";
import { dkimSignatures, isSharedProviderDomain } from "./dkim";
import { headerValue, parseMessage } from "./parse";

/** What a person sees about a loaded email before anything is checked. Display only: none of it is trusted. */
export interface AlertSummary {
  /**
   * The signing domain to check: a supported bank's own `d=` if the email has one, otherwise the
   * first signature's, so the page can say who did sign it. Null without a DKIM signature.
   */
  domain: string | null;
  kind: "credit" | "debit" | null;
  subject: string;
  from: string;
  date: string;
}

/**
 * RFC 2047 encoded words ("=?UTF-8?B?…?=") as readable text. Only for showing to a person: the
 * signature and the circuit work on the raw bytes.
 */
export function decodeEncodedWords(value: string): string {
  return value
    .replace(/(\?=)\s+(?==\?)/g, "$1")
    .replace(/=\?([^?\s]+)\?([bq])\?([^?]*)\?=/gi, (word, charset: string, enc: string, text: string) => {
      try {
        const binary = enc.toLowerCase() === "b"
          ? atob(text)
          : text.replace(/_/g, " ").replace(/=([0-9a-f]{2})/gi, (_, h: string) => String.fromCharCode(parseInt(h, 16)));
        return new TextDecoder(charset).decode(Uint8Array.from(binary, (c) => c.charCodeAt(0)));
      } catch {
        return word;
      }
    });
}

/**
 * Works out which supported bank signed an alert and which kind it is. Banks often send through an
 * email service that adds its own signature, sometimes first, so every signature is looked at; a
 * shared provider's is never chosen, even if a caller lists it as supported (T27).
 */
export function identifyAlert(eml: string, supportedDomains: readonly string[]): AlertSummary {
  let msg;
  try {
    msg = parseMessage(eml);
  } catch {
    return { domain: null, kind: null, subject: "", from: "", date: "" };
  }
  const header = (name: string) => {
    const h = msg.headers.find((x) => x.name === name);
    return h ? decodeEncodedWords(headerValue(h)) : "";
  };
  const domains = dkimSignatures(msg).map((s) => s.domain);
  const domain = domains.find((d) => supportedDomains.includes(d) && !isSharedProviderDomain(d)) ?? domains[0] ?? null;
  const subject = header("subject");
  return { domain: domain || null, kind: alertKind(subject, msg.body), subject, from: header("from"), date: header("date") };
}

/** TestBank names the kind in the Subject, GTBank in a body sentence; Opay's Subject is fixed for sent transfers. */
function alertKind(subject: string, body: string): AlertSummary["kind"] {
  if (subject === OPAY_SUBJECT) return "debit";
  if (subject === GTBANK_SUBJECT) {
    const m = /\b(DEBIT|CREDIT)\s+transaction\b/i.exec(body);
    return m ? (m[1]!.toLowerCase() as "credit" | "debit") : null;
  }
  const m = /\b(debit|credit)\b/i.exec(subject);
  return m ? (m[1]!.toLowerCase() as "credit" | "debit") : null;
}
