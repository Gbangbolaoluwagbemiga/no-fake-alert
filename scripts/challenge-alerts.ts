/**
 * Makes the two emails for "Spot the fake" on the home page: one alert TestBank signed for
 * ₦500,000, and one it signed for ₦500 whose amount was then edited. The page checks both
 * signatures in the visitor's browser, so neither answer is written down here.
 *
 *   pnpm --filter @nofakealert/scripts exec tsx challenge-alerts.ts
 */
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { signCreditAlert } from "../apps/testbank/src/alert";
import { loadOrCreateKey } from "../apps/testbank/src/keys";

const key = loadOrCreateKey();
const alert = (naira: bigint) => signCreditAlert({
  to: "merchant@example.com", amountKobo: naira * 100n, last4: "3456", senderName: "ADA OKAFOR", narration: "NFA-7F3K2Q", date: new Date("2026-12-30T13:32:00Z"),
}, key);
const edited = alert(500n).replaceAll("NGN 500.00", "NGN 500,000.00");
writeFileSync(join(import.meta.dirname, "../apps/web/src/lib/challenge-alerts.json"), JSON.stringify([alert(500_000n), edited], null, 2) + "\n");
