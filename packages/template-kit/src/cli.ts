#!/usr/bin/env tsx
/**
 * nfa template test <file.eml> [--key key.pem | --dns] [--json]
 *
 * Checks whether a bank alert can be proven by No Fake Alert: DKIM domain, selector, key size,
 * h= coverage, l=, duplicate headers, and which fields are in signed headers vs the body.
 * The email is read from disk and never sent anywhere. --dns looks up only the bank's public
 * DKIM key record (selector._domainkey.domain), which is public DNS.
 */
import { readFileSync } from "node:fs";
import { resolveTxt } from "node:dns/promises";
import { parseArgs } from "node:util";
import { dkimSignatures, parseMessage } from "@nofakealert/prover";
import { analyzeEml, keyRecordName } from "./analyze";

const USAGE = "usage: nfa template test <file.eml> [--key key.pem | --dns] [--json]";
const [group, cmd, ...rest] = process.argv.slice(2);
if (group !== "template" || cmd !== "test") {
  console.error(USAGE);
  process.exit(group ? 1 : 0);
}
const { values, positionals } = parseArgs({ args: rest, allowPositionals: true, options: { key: { type: "string" }, dns: { type: "boolean", default: false }, json: { type: "boolean", default: false } } });
const file = positionals[0];
if (!file) {
  console.error(USAGE);
  process.exit(1);
}
const eml = readFileSync(file, "utf8");
const keys: Record<string, string> = {};
const sigs = dkimSignatures(parseMessage(eml));
if (values.key) {
  const k = readFileSync(values.key, "utf8");
  for (const s of sigs) keys[keyRecordName(s)] = k;
} else if (values.dns) {
  for (const s of sigs) {
    const name = keyRecordName(s);
    try { keys[name] = (await resolveTxt(name)).map((r) => r.join("")).join(""); } catch { /* reported as unknown key size */ }
  }
}

const r = await analyzeEml(eml, keys);
if (values.json) {
  console.log(JSON.stringify({ ...r, subject: undefined, from: undefined, to: undefined }, null, 2));
} else {
  const icon = { ok: "✔", warn: "!", fail: "✘" } as const;
  console.log(`From domain: ${r.fromDomain}   To signed: ${r.chosen?.covers.to ? "yes" : "no"}   Date: ${r.date ?? "-"}`);
  for (const s of r.signatures) {
    console.log(`DKIM d=${s.domain} s=${s.selector} a=${s.algorithm} c=${s.canonicalization} l=${s.bodyLengthTag ?? "none"} key=${s.keyBits ?? "?"} bits  h=${s.signedHeaders.join(":")}`);
  }
  console.log(`Signed Subject has: amount ${r.subjectHas.amount ? "yes" : "no"}, type ${r.subjectHas.kind ?? "no"}, masked account ${r.subjectHas.maskedAccount ? "yes" : "no"}, NFA reference ${r.subjectHas.reference ? "yes" : "no"}`);
  console.log(`Body has: amount ${r.bodyHas.amount ? "yes" : "no"}, account digits ${r.bodyHas.account ? "yes" : "no"}, date ${r.bodyHas.date ? "yes" : "no"}, session ID ${r.bodyHas.sessionId ? "yes" : "no"}`);
  console.log("");
  for (const f of r.findings) console.log(`${icon[f.level]} ${f.check}: ${f.detail}`);
  console.log(`\n${r.supported ? "SUPPORTABLE" : "NOT SUPPORTABLE"} (${r.proofPath} proof${r.binding.toAddress ? ", ToAddress binding" : r.binding.bodyAccount ? ", BodyAccount binding" : ""}). Nothing was sent anywhere.`);
}
process.exit(r.supported ? 0 : 2);
