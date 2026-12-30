# API

The hosted side of the demo:
- the **demo desk**, a TestBank merchant with its own Teller, buying and selling USDC;
- TestBank alert endpoints;
- the testnet faucet;
- the fee relayer for passkey accounts;
- an event indexer;
- the Naira Match Fund demo;
- the **platform API** (`/v1`): order status and signed webhooks for `nfa_attest`;
- two **fictional demo platforms** (`/demo/platforms`) that use it, for /platforms.

Live: https://api-production-01a06e64.up.railway.app/healthz

```sh
pnpm --filter @nofakealert/api start   # no secrets needed: generates testnet keys into .local/ (mode 600)
pnpm --filter @nofakealert/api test
API_URL=http://localhost:8787 pnpm --filter @nofakealert/api e2e:sell   # live sell flow on testnet
```

Env is validated with zod at startup (`src/env.ts`; see `.env.example`).

| Route | What |
|---|---|
| `GET /healthz`, `/desk`, `/sell`, `/fund`, `/rate` | Status, and what a taker needs to pay the desk. `/rate` is the CBN official rate, indicative only |
| `POST /testbank/pay`, `/testbank/alert`, `/testbank/debit` | DKIM-signed TestBank alerts (a public test key, D-006). `tamper` edits one digit after signing. `/testbank/alert` takes `kind: "credit" \| "debit"`; debit needs `recipientLast4` and `recipientName` |
| `POST /receipts`, `GET /receipts/:id` | Alert receipts for traders (D-032). Body `{circuit, proof, publicInputs}` (base64). Stored only if `nfa_verifier` accepts it; the id is a content hash, so the same bytes give the same id. `GET` returns the bytes plus `sameAlert` (other receipts with the same nullifier) for the viewer to re-check on-chain. 20 new per IP per hour |
| `GET /deals/:id/jobs`, `/jobs/:id`, `/sell/:id` | Teller and sell-desk progress for a deal |
| `POST /faucet` | 25 testnet USDC; rate-limited per IP and address |
| `POST /relayer` | Fee sponsorship for passkey accounts (T22): function allowlist, fee cap, per-IP, account and deal limits |
| `POST /evidence`, `GET /evidence/:dealId`, `GET /arbiter`, `POST /arbiter/rule` | Dispute evidence (hash on-chain) and the demo arbiter |
| `POST /telegram/link` | Shared Telegram bot: a one-time (10 min) `t.me/<bot>?start=<code>` link that makes the opening chat follow an address's deals. Public on-chain facts only; 30 per IP per hour (`src/telegram.ts`) |
| `GET /telegram/link/:code`, `POST /telegram/link/:code/unlink` | Whether that code is `pending`, `linked` or `expired`, and undoing the link. Only the page that made the code knows it |
| `POST /telegram/teller/link`, `POST /telegram/teller/notify` | A merchant's Teller asks for a private-chat link, or sends its own alert to that chat. Signed with the ad's `teller_signer` key (checked on-chain), within 5 minutes, never replayable |
| `GET /telegram`, `GET /telegram/status/:address` | Whether the bot is on (and its username); how many chats follow an address |
| `GET /kyc/:address`, `POST /kyc/mock` | **MOCK KYC: test only** (only without Didit keys, or with `KYC_PROVIDER=mock`; the hosted API refuses it). Returns only a verified flag and which providers are offered |
| `POST /kyc/didit/session`, `POST /kyc/didit/complete`, `POST /kyc/didit/webhook` | Didit ID check (document + liveness), when the `DIDIT_*` settings are present. The webhook must carry a valid `X-Signature-V2` within 5 minutes and is deduplicated on `event_id`; the name is always re-read from Didit's decision endpoint (`src/didit.ts`) |
| `GET /v1/attest`, `/v1/platforms/:platform`, `/v1/orders/:platform/:orderId` | Platform totals and one order's status and proven facts (bytes as hex, amounts as strings) |
| `POST /v1/webhooks` | Register a webhook. Body `{platform, url, timestamp, signature}`: the platform's Stellar key signs `nfa-webhook-register:v1:<platform>:<url>:<timestamp>` (±5 min). Returns the `whsec_…` secret once. Deliveries are at-least-once, signed `nfa-signature: t=…,v1=<HMAC-SHA256 of "t.body">`, saved before the event is marked as read and retried for about 2 days until a 2xx (410 stops them). Drop duplicates by `nfa-event-id`. Only https URLs that resolve to public IPs, enforced on the connection itself, redirects refused (SSRF) |
| `GET /demo/platforms`, `POST /demo/platforms/:p/orders`, `…/:id/pay`, `…/:id/reuse` | Demo Platform A and B (fictional). `orders` takes `{naira, merchant: "desk" \| "cloud"}`; `pay` takes `{tamper, token}`, and a genuine payment needs a TestBank account token and is debited from it. Cloud-desk orders are proven by the cloud Teller service. `reuse` tries the paid alert on the other platform and reports the refusal (demo-desk orders) |
| `GET /stats/origin` | Splits on-chain activity into our own test addresses and the rest (an upper bound: browser tests make fresh wallets) |
| `GET /events`, `/registry/changelog`, `/stats/offchain` | Indexed contract events and off-chain counters (forged alerts blocked) |

**Every key that signs** (desk, arbiter, relayer channels, sponsor) **goes through one queue
per account** (`submit()` in `src/serial.ts`). Each transaction is built inside the queue,
so two calls never collide on a sequence number.

On SIGTERM the desk pauses its ads, so nobody opens a deal no Teller is watching.
