#!/usr/bin/env tsx
/**
 * TESTBANK CLI: writes a real DKIM-signed alert email for the fictional TestBank.
 *
 *   # From a live testnet deal: amount, reference and recipient digits come from the chain.
 *   pnpm testbank credit --deal 12 [--to desk@merchant.testbank.nfa] [--out teller-inbox/]
 *   pnpm testbank debit  --deal 12 [--to you@payer.testbank.nfa] [--out debit.eml]
 *
 *   # Or by hand:
 *   pnpm testbank credit --to merchant@example.com --amount 50,013.00 --last4 3456 \
 *     --name "ADEBAYO TUNDE" --narration NFA-7F3K2Q [--date 2026-12-15T18:00:00Z]
 *
 * --out a folder (Teller's watched inbox) drops the alert there like a mail rule would.
 * --tamper edits one digit of the amount after signing, the way a fraudster would (T3).
 */
import { existsSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { nairaToKobo } from "@nofakealert/bank-templates";
import { decodeReference, reader, TESTNET } from "@nofakealert/sdk";
import { signCreditAlert, signDebitAlert, tamperAmount } from "./alert.js";
import { loadOrCreateKey } from "./keys.js";

/** The hosted demo desk's alert inbox and account (apps/api/src/desk.ts). */
const DESK_INBOX = "desk@merchant.testbank.nfa";
const DESK_NAME = "NFA DEMO DESK";

const USAGE = `usage:
  testbank credit --deal <id> [--to <merchant inbox>] [--name <PAYER NAME>] [--out <file|dir>] [--tamper]
  testbank debit  --deal <id> [--to <payer inbox>] [--recipient-name <NAME>] [--out <file|dir>]
  testbank credit --to <email> --amount <50,013.00> --last4 <1234> --name <NAME> --narration <text> [--date ISO]`;

const [command, ...rest] = process.argv.slice(2);
if (command !== "credit" && command !== "debit") {
  console.error(USAGE);
  process.exit(command && command !== "--help" ? 1 : 0);
}
const { values } = parseArgs({
  args: rest,
  options: {
    deal: { type: "string" },
    to: { type: "string" },
    amount: { type: "string" },
    last4: { type: "string" },
    name: { type: "string" },
    "recipient-name": { type: "string" },
    narration: { type: "string", default: "" },
    date: { type: "string" },
    out: { type: "string" },
    tamper: { type: "boolean", default: false },
  },
});
const fail = (m: string): never => {
  console.error(`${m}\n\n${USAGE}`);
  process.exit(1);
};

const key = loadOrCreateKey();
let eml: string;
let label: string;

if (values.deal) {
  if (!/^\d+$/.test(values.deal)) fail("--deal must be a deal id");
  const deal = await reader(TESTNET).deal(BigInt(values.deal)).catch(() => fail(`deal ${values.deal} not found on testnet`));
  const reference = decodeReference(deal.reference) ?? "";
  const recipientLast4 = String(deal.recipient.last4).padStart(4, "0");
  const date = values.date ? new Date(values.date) : undefined;
  if (command === "credit") {
    eml = signCreditAlert({
      to: (values.to ?? DESK_INBOX).toLowerCase(),
      amountKobo: deal.naira_kobo,
      last4: recipientLast4,
      senderName: values.name ?? "TESTBANK CUSTOMER",
      narration: reference,
      ...(date ? { date } : {}),
    }, key);
  } else {
    const r = signDebitAlert({
      to: (values.to ?? "you@payer.testbank.nfa").toLowerCase(),
      amountKobo: deal.naira_kobo,
      last4: "2468",
      recipientLast4,
      recipientName: values["recipient-name"] ?? DESK_NAME,
      narration: reference,
      ...(date ? { date } : {}),
    }, key);
    eml = r.eml;
    console.error(`session ID ${r.sessionId} (keep it: the arbiter may ask you to reveal it)`);
  }
  label = `${command}-deal-${values.deal}`;
} else {
  if (command === "debit") fail("debit needs --deal");
  for (const k of ["to", "amount", "last4", "name"] as const) if (!values[k]) fail(`missing --${k}`);
  eml = signCreditAlert({
    to: values.to!.toLowerCase(),
    amountKobo: nairaToKobo(values.amount!),
    last4: values.last4!,
    senderName: values.name!,
    narration: values.narration!,
    ...(values.date ? { date: new Date(values.date) } : {}),
  }, key);
  label = "credit";
}

if (values.tamper) eml = tamperAmount(eml);

if (values.out) {
  const out = existsSync(values.out) && statSync(values.out).isDirectory() ? join(values.out, `${label}-${Date.now()}.eml`) : values.out;
  writeFileSync(out, eml);
  console.error(`wrote ${out}${values.tamper ? " (tampered: its DKIM signature no longer matches)" : ""}`);
} else {
  process.stdout.write(eml);
}
