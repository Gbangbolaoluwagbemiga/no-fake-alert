/**
 * Signs the TestBank alert that visitors edit on the home page. The page checks its signature in
 * the visitor's browser after every edit, so no answer is written down there.
 *
 *   pnpm --filter @nofakealert/scripts exec tsx demo-alert.ts
 */
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { signCreditAlert } from "../apps/testbank/src/alert";
import { loadOrCreateKey } from "../apps/testbank/src/keys";

const eml = signCreditAlert({
  to: "merchant@example.com", amountKobo: 50_000_000n, last4: "3456", senderName: "ADA OKAFOR", narration: "NFA-7F3K2Q", date: new Date("2026-12-30T13:32:00Z"),
}, loadOrCreateKey());
writeFileSync(join(import.meta.dirname, "../apps/web/src/lib/demo-alert.json"), JSON.stringify({ eml }, null, 2) + "\n");
