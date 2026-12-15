/**
 * Prints an nfa-registry KeyEntry (JSON, as `stellar contract invoke` takes it) for a bank's
 * DKIM key. The hashes are computed from the public key and domains the same way the
 * circuits compute them, so a proof signed by this key matches the entry.
 *
 *   pnpm --filter @nofakealert/scripts registry-entry \
 *     --key ../fixtures/testbank/keys/nfa2026._domainkey.alerts.testbank.nfa.txt \
 *     --dkim-domain alerts.testbank.nfa --from-domain testbank.nfa --selector nfa2026 \
 *     --binding ToAddress --kinds credit,debit
 *
 * `--key` takes a PEM public key or the DKIM DNS TXT record (`v=DKIM1; k=rsa; p=...`),
 * e.g. saved from `dig +short TXT <selector>._domainkey.<domain>`.
 */
import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { commitments, initHasher, keyHash, keyLimbs, modulusFromKey } from "@nofakealert/prover";

const { values } = parseArgs({
  options: {
    key: { type: "string" },
    "dkim-domain": { type: "string" },
    "from-domain": { type: "string" },
    selector: { type: "string" },
    binding: { type: "string", default: "ToAddress" },
    kinds: { type: "string", default: "credit" },
    "valid-from": { type: "string", default: "0" },
    "valid-until": { type: "string", default: "0" },
  },
});

function need(name: keyof typeof values): string {
  const v = values[name];
  if (typeof v !== "string" || v === "") throw new Error(`--${name} is required`);
  return v;
}

const field = (v: bigint) => v.toString(16).padStart(64, "0");

await initHasher();
const raw = readFileSync(need("key"), "utf8").replace(/"\s*"/g, "").replace(/"/g, "");
const modulus = modulusFromKey(raw);
const binding = { ToAddress: 0, BodyAccount: 1 }[need("binding")];
if (binding === undefined) throw new Error("--binding must be ToAddress or BodyAccount");
let kindMask = 0;
for (const k of need("kinds").split(",")) {
  if (k === "credit") kindMask |= 1;
  else if (k === "debit") kindMask |= 2;
  else throw new Error(`unknown kind ${k}`);
}

const entry = {
  dkim_domain_hash: field(commitments.dkimDomain(need("dkim-domain"))),
  from_domain_hash: field(commitments.fromDomain(need("from-domain"))),
  selector: need("selector"),
  key_hash: field(keyHash(modulus)),
  key_bits: keyLimbs(modulus).bits,
  binding,
  valid_from: Number(need("valid-from")),
  valid_until: Number(need("valid-until")),
  kind_mask: kindMask,
  revoked: false,
};
process.stdout.write(JSON.stringify(entry) + "\n");
