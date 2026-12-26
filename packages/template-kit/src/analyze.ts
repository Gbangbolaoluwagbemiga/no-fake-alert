import { templateFor } from "@nofakealert/bank-templates";
import {
  base64ToBytes, bytesToBase64, dkimSignatures, headerValue, isSharedProviderDomain, modulusFromKey, parseMessage, relaxedBody, signedHeaderString, simpleBody,
  type DkimSignature, type ParsedMessage,
} from "@nofakealert/prover/browser";

/**
 * Inspects one bank alert email and says whether No Fake Alert can prove it, and how.
 * Everything runs locally, in Node or a browser (WebCrypto only). The report contains header facts and yes/no findings; callers
 * decide what to print (the CLI never prints the body).
 */

export type Level = "ok" | "warn" | "fail";
export interface Finding { level: Level; check: string; detail: string }

export interface SignatureReport {
  domain: string;
  selector: string;
  algorithm: string;
  canonicalization: string;
  signedHeaders: string[];
  covers: { from: boolean; subject: boolean; date: boolean; to: boolean };
  bodyLengthTag: string | null;
  sharedProvider: boolean;
  alignedWithFrom: boolean;
  keyBits: number | null;
  headerSignature: "valid" | "invalid" | "no key";
  bodyHash: "valid" | "invalid" | "unsupported";
}

export interface TemplateReport {
  from: string;
  fromDomain: string;
  to: string | null;
  subject: string;
  date: string | null;
  duplicates: string[];
  signatures: SignatureReport[];
  /** The signature a circuit would use: bank-owned, covering from/subject/date. */
  chosen: SignatureReport | null;
  subjectHas: { amount: boolean; kind: "credit" | "debit" | null; maskedAccount: boolean; reference: boolean };
  /** `account`: masked digits, or a full 10-digit account number as Opay prints it. `date`: a date with a time. */
  bodyHas: { amount: boolean; account: boolean; date: boolean; sessionId: boolean };
  knownTemplate: { bankId: string; kind: string } | null;
  binding: { toAddress: boolean; bodyAccount: boolean };
  proofPath: "header-only" | "body" | "none";
  findings: Finding[];
  supported: boolean;
}

const AMOUNT = /(?:NGN|₦|N)\s?[0-9][0-9,]*\.[0-9]{2}/i;
const MASKED = /(?:\*{2,}|X{3,})\s?[0-9]{3,4}\b/i;
const KIND = /\b(credit|debit|cr|dr)\b/i;
const SESSION = /\b[0-9]{30}\b/;
/** Bodies often show whole naira with no kobo ("NGN 50013"); a bare "N" is too common in prose to count there. */
const BODY_AMOUNT = /(?:NGN|₦)\s?[0-9][0-9,]*(?:\.[0-9]{2})?\b/i;

const FULL_ACCOUNT = /\baccount\b[^0-9]{0,40}[0-9]{10}\b/i;
const YEAR = /\b20[0-9]{2}\b/;
const TIME = /\b[0-9]{1,2}:[0-9]{2}\b/;

/** Readable text of a body for field detection only (never for hashing): undo quoted-printable, drop tags, decode &nbsp;. */
export function bodyTextForDetection(body: string, transferEncoding: string | null): string {
  const enc = transferEncoding?.trim().toLowerCase();
  let t = body;
  // Multipart alerts name the encoding on each part instead of in the top headers.
  if (enc === "quoted-printable" || /^content-transfer-encoding:\s*quoted-printable/im.test(body)) {
    // Bytes, then UTF-8: a naira sign arrives as =E2=82=A6.
    t = t.replace(/=\r?\n/g, "").replace(/(?:=[0-9A-F]{2})+/gi, (run) => new TextDecoder().decode(Uint8Array.from(run.slice(1).split("="), (h) => parseInt(h, 16))));
  }
  return t.replace(/<[^>]+>/g, " ").replace(/&nbsp;/gi, " ").replace(/&#160;/g, " ").replace(/&#8358;|&#x20a6;/gi, "₦").replace(/\s+/g, " ");
}

const one = (msg: ParsedMessage, name: string) => {
  const h = msg.headers.filter((x) => x.name === name);
  return h.length ? headerValue(h[h.length - 1]!) : null;
};
const addressOf = (v: string | null) => (v ? (/<([^>]+)>/.exec(v)?.[1] ?? v).trim().toLowerCase() : null);
const domainOf = (addr: string | null) => (addr?.split("@")[1] ?? "").toLowerCase();

/** d= may be the From domain, a subdomain of it, or its parent (e.g. alerts.bank.com and bank.com). */
function aligned(d: string, from: string) {
  return !!d && !!from && (d === from || d.endsWith("." + from) || from.endsWith("." + d));
}

async function checkSignature(msg: ParsedMessage, sig: DkimSignature, keyPem: string | null, fromDomain: string): Promise<SignatureReport> {
  const covers = (n: string) => sig.signedHeaderNames.includes(n);
  const c = sig.tags.get("c") ?? "simple/simple";
  let headerSignature: SignatureReport["headerSignature"] = "no key";
  let keyBits: number | null = null;
  if (keyPem) {
    try {
      keyBits = modulusFromKey(keyPem).toString(2).length;
      const b64 = keyPem.includes("BEGIN PUBLIC KEY") ? keyPem.replace(/-----[^-]+-----/g, "") : (/p=([^;]+)/.exec(keyPem)?.[1] ?? "");
      const { text } = signedHeaderString(msg, sig);
      const key = await crypto.subtle.importKey("spki", base64ToBytes(b64.replace(/\s/g, "")) as BufferSource, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
      headerSignature = (await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, base64ToBytes(sig.tags.get("b") ?? "") as BufferSource, new TextEncoder().encode(text))) ? "valid" : "invalid";
    } catch {
      headerSignature = "invalid";
    }
  }
  let bodyHash: SignatureReport["bodyHash"] = "unsupported";
  const bodyCanon = c.split("/")[1] ?? "simple";
  const l = sig.tags.get("l");
  if (!l) {
    const canon = bodyCanon === "relaxed" ? relaxedBody(msg.body) : simpleBody(msg.body);
    bodyHash = bytesToBase64(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(canon)))) === sig.tags.get("bh") ? "valid" : "invalid";
  }
  return {
    domain: sig.domain,
    selector: sig.selector,
    algorithm: sig.tags.get("a") ?? "",
    canonicalization: c,
    signedHeaders: sig.signedHeaderNames,
    covers: { from: covers("from"), subject: covers("subject"), date: covers("date"), to: covers("to") },
    bodyLengthTag: l ?? null,
    sharedProvider: isSharedProviderDomain(sig.domain),
    alignedWithFrom: aligned(sig.domain, fromDomain),
    keyBits,
    headerSignature,
    bodyHash,
  };
}

/** Where a signature's public key lives in DNS. */
export const keyRecordName = (s: { selector: string; domain: string }) => `${s.selector}._domainkey.${s.domain}`;

/**
 * @param keys DKIM public keys by `selector._domainkey.domain` (PEM or a TXT record with p=).
 *             The CLI fills this from a --key file or a DNS lookup of the public record.
 */
export async function analyzeEml(eml: string, keys: Record<string, string> = {}): Promise<TemplateReport> {
  const msg = parseMessage(eml);
  const findings: Finding[] = [];
  const add = (level: Level, check: string, detail: string) => findings.push({ level, check, detail });

  const from = one(msg, "from") ?? "";
  const fromDomain = domainOf(addressOf(from));
  const to = addressOf(one(msg, "to"));
  const subject = one(msg, "subject") ?? "";
  const date = one(msg, "date");

  const duplicates = ["from", "subject", "date", "to"].filter((n) => msg.headers.filter((h) => h.name === n).length > 1);
  if (duplicates.length) add("fail", "duplicate headers", `${duplicates.join(", ")} appear more than once; the circuit rejects this (T5)`);
  else add("ok", "duplicate headers", "none");

  const signatures = await Promise.all(dkimSignatures(msg).map((s) => checkSignature(msg, s, keys[keyRecordName(s)] ?? null, fromDomain)));
  if (!signatures.length) add("fail", "DKIM", "no DKIM-Signature header: this alert can't be proven");
  for (const s of signatures) {
    const label = `d=${s.domain} s=${s.selector}`;
    if (s.sharedProvider) add("warn", label, "signed by a shared email service; it proves the service sent it, not the bank, so it is never used (T27)");
    else if (!s.alignedWithFrom) add("warn", label, `signing domain doesn't match From (${fromDomain}); usable only if the bank owns ${s.domain}`);
    if (s.bodyLengthTag) add("fail", label, `has l=${s.bodyLengthTag}: unsigned text could be appended, so this signature is rejected (T4)`);
    if (!/rsa-sha256/i.test(s.algorithm)) add("fail", label, `algorithm ${s.algorithm || "missing"}; only rsa-sha256 is supported`);
    if (!s.canonicalization.startsWith("relaxed")) add("warn", label, `header canonicalization ${s.canonicalization}; the circuits support relaxed`);
  }

  const bodyText = bodyTextForDetection(msg.body, one(msg, "content-transfer-encoding"));
  const bodyHas = { amount: BODY_AMOUNT.test(bodyText), account: MASKED.test(bodyText) || FULL_ACCOUNT.test(bodyText), date: YEAR.test(bodyText) && TIME.test(bodyText), sessionId: SESSION.test(bodyText) };
  // The alert's time must be signed: in the Date header, or in the body as Opay does.
  const dated = (s: SignatureReport) => s.covers.date || (s.bodyHash === "valid" && bodyHas.date);
  const usable = signatures.filter((s) => !s.sharedProvider && !s.bodyLengthTag && /rsa-sha256/i.test(s.algorithm) && s.covers.from && s.covers.subject && dated(s));
  const chosen = usable.find((s) => s.alignedWithFrom) ?? usable[0] ?? null;
  if (!chosen && signatures.length) add("fail", "bank signature", "no bank-owned rsa-sha256 signature that covers from, subject and a date (in the header or the signed body)");
  if (chosen) {
    add("ok", "bank signature", `d=${chosen.domain} s=${chosen.selector}, h= covers from, subject${chosen.covers.date ? ", date" : ""}${chosen.covers.to ? ", to" : ""}`);
    if (!chosen.covers.date) add("warn", "date", "the Date header isn't signed, so the time must be read from the signed body");
    if (chosen.keyBits) add(chosen.keyBits >= 2048 ? "ok" : "warn", "key size", `${chosen.keyBits}-bit RSA${chosen.keyBits < 2048 ? " (weaker; flag it in docs/BANKS.md)" : ""}`);
    else add("warn", "key size", "unknown: pass --key or --dns to fetch the public key");
    if (chosen.headerSignature === "valid") add("ok", "signature", "verifies locally with the bank's public key");
    else if (chosen.headerSignature === "invalid") add("fail", "signature", "does not verify: the email was changed, or the key is wrong (T3)");
    if (chosen.bodyHash === "invalid") add("warn", "body hash", "doesn't match: fine for header-only proofs, fatal for body proofs (forwarding or copy-paste can change the body)");
  }

  const subjectHas = {
    amount: AMOUNT.test(subject),
    kind: ((): "credit" | "debit" | null => { const m = KIND.exec(subject)?.[1]?.toLowerCase(); return m ? (m.startsWith("c") ? "credit" : "debit") : null; })(),
    maskedAccount: MASKED.test(subject),
    reference: /NFA-[A-Z0-9]{6}/.test(subject),
  };

  const toCovered = !!chosen?.covers.to && !!to;
  const bodyBound = !!chosen && !chosen.bodyLengthTag && chosen.bodyHash === "valid" && bodyHas.account;
  const binding = { toAddress: toCovered, bodyAccount: bodyBound };
  add(toCovered || bodyBound ? "ok" : "fail", "recipient binding",
    toCovered ? "To: is signed: ToAddress binding works (T30)" : bodyBound ? "account digits in the signed body: BodyAccount binding works" : "neither To: is signed nor account digits are in a signed body; the recipient can't be bound (T30), so this template can't be supported");

  let proofPath: TemplateReport["proofPath"] = "none";
  if (chosen && subjectHas.amount && subjectHas.kind) proofPath = "header-only";
  else if (chosen && bodyHas.amount && chosen.bodyHash === "valid") proofPath = "body";
  add(proofPath === "none" ? "fail" : "ok", "proof path",
    proofPath === "header-only" ? "amount and credit/debit are in the signed Subject: header-only proof (fast)"
      : proofPath === "body" ? "amount is only in the body: needs a body proof (slower, partial SHA-256)"
        : "the amount isn't in a signed place this kit can find");

  const known = templateFor(subject);
  const knownTemplate = known ? { bankId: known.bankId, kind: known.kind } : null;
  if (knownTemplate) add("ok", "template", `matches ${knownTemplate.bankId} ${knownTemplate.kind}`);
  else add("warn", "template", "no template in packages/bank-templates matches this Subject yet (see docs/ADD_A_BANK.md)");

  const supported = !findings.some((f) => f.level === "fail" && f.check !== "template");
  return { from, fromDomain, to, subject, date, duplicates, signatures, chosen, subjectHas, bodyHas, knownTemplate, binding, proofPath, findings, supported };
}
