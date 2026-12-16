# API

The hosted side of the demo:
- the **demo desk**, a TestBank merchant with its own Teller, buying and selling USDC;
- TestBank alert endpoints;
- the testnet faucet;
- the fee relayer for passkey accounts;
- an event indexer;
- the Naira Match Fund demo.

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
| `POST /testbank/pay`, `/testbank/alert`, `/testbank/debit` | DKIM-signed TestBank alerts (a public test key, D-006). `tamper` edits one digit after signing |
| `GET /deals/:id/jobs`, `/jobs/:id`, `/sell/:id` | Teller and sell-desk progress for a deal |
| `POST /faucet` | 25 testnet USDC; rate-limited per IP and address |
| `POST /relayer` | Fee sponsorship for passkey accounts (T22): function allowlist, fee cap, per-IP, account and deal limits |
| `POST /evidence`, `GET /evidence/:dealId`, `GET /arbiter`, `POST /arbiter/rule` | Dispute evidence (hash on-chain) and the demo arbiter |
| `GET /kyc/:address`, `POST /kyc/mock` | **MOCK KYC: test only** (`KYC_PROVIDER=mock`). Returns only a verified flag |
| `GET /events`, `/registry/changelog`, `/stats/offchain` | Indexed contract events and off-chain counters (forged alerts blocked) |

**Every key that signs** (desk, arbiter, relayer channels, sponsor) **goes through one queue
per account** (`submit()` in `src/serial.ts`). Each transaction is built inside the queue,
so two calls never collide on a sequence number.

On SIGTERM the desk pauses its ads, so nobody opens a deal no Teller is watching.
