# Teller

The merchant's agent. It watches for bank alert emails, matches each one to an open deal by
its unique amount, proves the email locally and calls `release_with_proof`. That's what
makes auto-release happen. It runs on the merchant's machine with **only the scoped teller
key**, which can heartbeat and flag but never move funds (T32).

```sh
cp apps/teller/.env.example .env.teller   # fill in the teller key, merchant address, ad ids, alert address, salt
pnpm --filter @nofakealert/teller start   # or: docker compose --profile teller up
```

## The money path is rule-based

`src/pipeline.ts`:
1. DKIM pre-check.
2. Template parse.
3. The `To:` address must be the merchant's inbox (T30).
4. Match the open deal for the exact amount.
5. Reference and date checks.
6. Optional KYC name match (T19, hold on mismatch).
7. Native proof.
8. `release_with_proof`.

No LLM is anywhere on this path, and email text is never an instruction (T21,
`test/pipeline.test.ts` includes a malicious email body).

**Anomalies are held for the merchant with a reason they can act on** (`test/anomaly.test.ts`):

| Case | What Teller says |
|---|---|
| Partial payment | "₦5,000.00 still owed" |
| Overpayment | the excess |
| Deal already settled | refund the sender |
| No reference | unrelated, or the bank cut the narration |
| Duplicate alert | reported before any proof is made |
| Late payment on a still-open deal | released, with a note |

## Inbox sources and their privacy trade-offs

| Source | Config | Trade-off |
|---|---|---|
| Watched folder (`src/inbox.ts`) | `INBOX_DIR` | Nothing leaves the machine; a mail rule or script drops `.eml` files in. Used by TestBank and the tests. |
| IMAP (`src/imap.ts`) | `IMAP_HOST`, `IMAP_USER`, `IMAP_PASS` (app password), `IMAP_FROM` | IMAP can't be scoped, so prefer a mailbox that only receives forwarded bank alerts. Teller searches only for `IMAP_FROM` senders. Tested against a real IMAP server in CI (GreenMail): DKIM survives delivery and fetch. |
| Forwarding rule | a forwarding rule into either of the above | DKIM signs the original `To:`, so forwarding keeps it; check per bank. |
| Gmail API (read-only) | not built | IMAP with an app password covers Gmail today. |

## Chat (optional)

Telegram (grammY) answers the merchant and buyers: deal status, today's trades, earnings.
Free-text questions go to Claude, which gets a read-only, email-free snapshot and has no
signer. Its reply is only ever text (D-023).

## Health

`GET /healthz` on `PORT` (default 8788) returns the teller address and metrics: alerts,
releases, proving time and failures.
