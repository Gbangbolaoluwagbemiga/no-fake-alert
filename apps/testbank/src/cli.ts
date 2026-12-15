#!/usr/bin/env tsx
/**
 * TESTBANK CLI: writes a real DKIM-signed alert email for the fictional TestBank.
 *
 *   pnpm testbank credit --to merchant@example.com --amount 50,013.00 --last4 3456 \
 *     --name "ADEBAYO TUNDE" --narration NFA-7F3K2Q [--date 2026-12-15T18:00:00Z] [--out alert.eml]
 *
 * With --out pointing into Teller's watched folder, Teller picks it up like a real alert.
 */
import { writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { nairaToKobo } from "@nofakealert/bank-templates";
import { signCreditAlert } from "./alert.js";
import { loadOrCreateKey } from "./keys.js";

const [command, ...rest] = process.argv.slice(2);
if (command !== "credit") {
  console.error("usage: testbank credit --to <email> --amount <50,013.00> --last4 <1234> --name <NAME> --narration <text> [--date ISO] [--out file]");
  process.exit(command ? 1 : 0);
}
const { values } = parseArgs({
  args: rest,
  options: {
    to: { type: "string" },
    amount: { type: "string" },
    last4: { type: "string" },
    name: { type: "string" },
    narration: { type: "string", default: "" },
    date: { type: "string" },
    out: { type: "string" },
  },
});
for (const k of ["to", "amount", "last4", "name"] as const) {
  if (!values[k]) {
    console.error(`missing --${k}`);
    process.exit(1);
  }
}
const eml = signCreditAlert(
  {
    to: values.to!,
    amountKobo: nairaToKobo(values.amount!),
    last4: values.last4!,
    senderName: values.name!,
    narration: values.narration!,
    ...(values.date ? { date: new Date(values.date) } : {}),
  },
  loadOrCreateKey(),
);
if (values.out) {
  writeFileSync(values.out, eml);
  console.error(`wrote ${values.out}`);
} else {
  process.stdout.write(eml);
}
