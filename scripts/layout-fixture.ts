/**
 * Writes the body-proof fixtures, so CI exercises those circuits without any real email:
 * - LayoutBank: a fictional alert with GTBank's body layout, signed by a committed 1024-bit
 *   TEST key under layoutbank.test (never gtbank.com);
 * - LayoutPay: a fictional transfer alert with Opay's rows, signed by a committed 2048-bit
 *   TEST key under layoutpay.test (never opay-nigeria.com).
 *   pnpm --filter @nofakealert/scripts layout-fixture
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { layoutKey, opayLayoutKey, signLayoutAlert, signOpayLayoutAlert } from "@nofakealert/testbank";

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

const payDir = join(import.meta.dirname, "../fixtures/testbank/layoutpay");
mkdirSync(payDir, { recursive: true });
const payPriv = join(payDir, "layoutpay-test-key.private.pem");
if (!existsSync(payPriv)) {
  const k = opayLayoutKey();
  writeFileSync(payPriv, k.privateKeyPem);
  writeFileSync(join(payDir, "layoutpay-test-key.public.pem"), k.publicKeyPem);
}
const debit = signOpayLayoutAlert(
  { to: "payer@example.com", name: "ADA FICTIONAL MERCHANT", bank: "Guaranty Trust Bank", account: "0123453456", amount: "50,013.00", transactionNo: "123456789012345678901234", date: "Dec 24th, 2026 10:15:00" },
  readFileSync(payPriv, "utf8"),
);
writeFileSync(join(payDir, "debit-50013.eml"), debit);
console.log("wrote", payDir);
