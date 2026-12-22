/**
 * Writes the LayoutBank fixture: a fictional alert with GTBank's body layout, signed by a
 * committed 1024-bit TEST key under layoutbank.test (never gtbank.com). Contract and prover
 * tests use it, so CI exercises the body-proof circuit without any real email.
 *   pnpm --filter @nofakealert/scripts layout-fixture
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { layoutKey, signLayoutAlert } from "@nofakealert/testbank";

const dir = join(import.meta.dirname, "../fixtures/testbank/layoutbank");
mkdirSync(dir, { recursive: true });
const priv = join(dir, "layoutbank-test-key.private.pem");
const pub = join(dir, "layoutbank-test-key.public.pem");
if (!existsSync(priv)) {
  const k = layoutKey();
  writeFileSync(priv, k.privateKeyPem);
  writeFileSync(pub, k.publicKeyPem);
}
const eml = signLayoutAlert({ to: "merchant@example.com", amountNaira: "50013", last4: "3456" }, readFileSync(priv, "utf8"));
writeFileSync(join(dir, "credit-50013.eml"), eml);
console.log("wrote", dir);
