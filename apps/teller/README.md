# Teller

The merchant's agent. It watches for bank alert emails, matches each one to an open deal by
its unique amount, proves the email locally and calls `release_with_proof`. That's what
makes auto-release happen. It runs on the merchant's machine, or always on in the merchant's own
cloud account ([docs/TELLER_CLOUD.md](../../docs/TELLER_CLOUD.md): Render one click, Railway,
any Docker host), with **only the scoped teller key**, which can heartbeat and flag but never
move funds (T32). It is never hosted by NFA for real merchants: it reads their bank emails.

**Any-platform mode.** Set `ACCOUNT_LAST4` too and Teller also watches `nfa_attest`: for an
alert that matches no deal, it asks `order_for_amount` which platform's open order it pays,
proves it and calls `submit_proof`. The platform gets a `payment_verified` event (or webhook).
An alert that matches both a deal and an order is held for the merchant, never guessed.

```sh
cp apps/teller/.env.example .env.teller   # fill in the teller key, merchant address, ad ids, alert address, salt
pnpm --filter @nofakealert/teller start   # or: docker compose --profile merchant up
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
| Gmail API (`src/gmail.ts`) | `GMAIL_CLIENT_ID`, `GMAIL_CLIENT_SECRET`, `GMAIL_REFRESH_TOKEN`, `GMAIL_FROM` | The narrowest option: the `gmail.readonly` scope can't send, delete or change mail, the query is fixed to `from:(<bank>) newer_than:2d`, and the merchant can revoke access in their Google account. Messages are fetched raw so DKIM still verifies. Tested with a mocked API (4 tests); not run against a live Google account here. |
| Telegram upload, opt-in (`src/telegram-eml.ts`) | `TELEGRAM_ACCEPT_EML=true` plus the Telegram settings | **Off by default.** The merchant forwards the alert to the bot as an `.eml` file (Gmail: ⋮ → Download message). The email passes through Telegram's servers on the way, which no other source does; proving still happens on this machine, and the email is never logged; like every alert it is saved on this machine until it is settled. Only the merchant's own chat is accepted; a screenshot gets a reply explaining why it can't be proven. 6 tests. |

## Restarts and failures

Teller saves each alert under `QUEUE_DIR` (default `INBOX_DIR/.queue`) before it acknowledges it, and deletes the email once the
alert has a final answer. If Stellar can't be reached or a proof fails, it tries again after 30 seconds, then 2, 10, 30 and 75 minutes. After the
last try the alert moves to `failed/` and the merchant is told. After a restart, Teller carries on with whatever was left; an alert
that had already paid is refused by the chain, so nothing is released twice. In the cloud, mount a volume and point `QUEUE_DIR` at it:
without one, alerts posted to the HTTP inbox don't survive a redeploy (mailbox sources are read again).

## Telegram: the shared bot (recommended) or your own

**Shared bot (`NFA_API_URL`, needs `AD_IDS`; no bot token).** NFA's API runs one Telegram bot for
everyone (`apps/api/src/telegram.ts`). Deal updates come from the chain, so they arrive even when
this machine is off. Teller adds only its own alerts (held, rejected or failed alerts, proven
platform orders), sent to your **private** chat and signed with the scoped Teller key; the API
checks the signature against your ad's `teller_signer` on-chain, so nobody else can post as your
Teller. On start Teller logs a one-time link (10 minutes): open it in Telegram and tap Start to
make that chat your private chat. For a new link, `curl http://127.0.0.1:8788/telegram-link`
(answers only to this machine). A cloud Teller can't be reached locally: set `TELLER_LINK_TOKEN`
(24+ random characters) and open `https://<your-teller>/telegram-link?token=<it>`; a browser is
forwarded to the bot, and without the exact token the endpoint answers 404 (`test/link-access.test.ts`).
The same token opens the **HTTP inbox**: `POST /inbox` (an alert as the body, `Authorization: Bearer <token>`)
and `GET /jobs?deal=<id>`, so a cloud Teller can take alerts that don't arrive by IMAP, such as TestBank's
([docs/TELLER_CLOUD.md](../../docs/TELLER_CLOUD.md#the-http-inbox-testbank-your-own-tooling)). The shared bot never accepts bank emails: they would pass
through NFA's server. 2 tests (`test/shared-bot.test.ts`), plus 14 on the API side.

**Your own bot (`TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`).** The original mode, below: Teller
runs a bot from your token, only while this machine runs. It is the only mode that can accept an
alert uploaded as an `.eml` (`TELEGRAM_ACCEPT_EML`).

## Chat (optional)

Telegram (grammY) and WhatsApp (Meta's WhatsApp Cloud API, `src/whatsapp.ts`) answer the
merchant and buyers with the same commands: deal status, today's trades, earnings. Both ping
the merchant when Teller releases, holds or rejects an alert. Free-text questions go to Groq (`GROQ_API_KEY`, D-044),
which gets a read-only, email-free snapshot and has no signer. Its reply is only ever text (D-023).

WhatsApp needs `WHATSAPP_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_MERCHANT_NUMBER`,
`WHATSAPP_VERIFY_TOKEN` and `WHATSAPP_APP_SECRET`. Outbound pings work from any machine. Inbound
messages arrive at `POST /whatsapp` on Teller's port, so that needs a public HTTPS URL (a tunnel
or a hosted Teller); every call's `X-Hub-Signature-256` is checked against the app secret.
Meta delivers free text only within 24 hours of the merchant's last message to the business
number. Tested with a mocked Cloud API (6 tests, including a prompt-injection message); not
run against a live WhatsApp number here, because that needs the owner's Meta business account.

## Health

`GET /healthz` on `PORT` (default 8788) returns the teller address and metrics: alerts,
releases, proving time and failures.
