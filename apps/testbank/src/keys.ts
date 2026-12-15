import { generateKeyPairSync } from "node:crypto";
import { existsSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * TESTBANK's DKIM key is a PUBLIC TEST KEY, committed on purpose (docs/DECISIONS.md D-006).
 * TESTBANK is fictional and testnet-only: anyone can sign TESTBANK alerts with this key, which
 * is what lets judges run the whole flow. No real bank key is ever stored in this repo.
 */
export const KEYS_DIR = join(dirname(fileURLToPath(import.meta.url)), "../../../fixtures/testbank/keys");
export const SELECTOR = "nfa2026";

export function keyPaths(dir = KEYS_DIR) {
  return {
    privateKey: join(dir, `${SELECTOR}.testbank-public-test-key.private.pem`),
    publicKey: join(dir, `${SELECTOR}.public.pem`),
    dnsRecord: join(dir, `${SELECTOR}._domainkey.alerts.testbank.nfa.txt`),
  };
}

export function loadOrCreateKey(dir = KEYS_DIR): { privateKeyPem: string; publicKeyPem: string; selector: string } {
  const p = keyPaths(dir);
  if (!existsSync(p.privateKey)) {
    mkdirSync(dir, { recursive: true });
    const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048, publicExponent: 65537 });
    const privateKeyPem = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
    const publicKeyPem = publicKey.export({ type: "spki", format: "pem" }).toString();
    const der = publicKey.export({ type: "spki", format: "der" }).toString("base64");
    writeFileSync(p.privateKey, privateKeyPem);
    writeFileSync(p.publicKey, publicKeyPem);
    writeFileSync(p.dnsRecord, `v=DKIM1; k=rsa; p=${der}\n`);
  }
  return {
    privateKeyPem: readFileSync(p.privateKey, "utf8"),
    publicKeyPem: readFileSync(p.publicKey, "utf8"),
    selector: SELECTOR,
  };
}
