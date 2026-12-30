---
name: no-fake-alert
description: Check whether a Nigerian naira bank transfer really happened. Use it to open a proof-of-payment order for a P2P platform and receive a signed webhook when it is paid, to read naira↔USDC ads and deals on the reference marketplace, to prove a bank alert email (.eml) locally and submit the proof, or to verify a payment inside another Soroban contract. Stellar testnet.
---

# No Fake Alert, for agents

No Fake Alert is proof of naira payment for P2P platforms: a platform's order is marked paid (and, in NFA's own reference market, USDC is released) only when a proof (Noir/UltraHonk) of the bank's own DKIM-signed alert email verifies on Stellar. A screenshot or an SMS can't release anything. The proof shows:
- the bank's registered key signed the email;
- the exact naira amount;
- the recipient (a salted hash of the `To:` address);
- the time.

The email itself is proven where it sits and never sent anywhere; the chain sees only the proof and its public outputs. Proofs are zero-knowledge UltraHonk (`UltraKeccakZKFlavor`, bb 6.1.0): they reveal nothing about the email beyond the public outputs. The upstream zero-knowledge verifier code is unaudited; say so if you describe it.

Network: **Stellar testnet**. App: https://no-fake-alert.vercel.app. Source: https://github.com/Gbangbolaoluwagbemiga/no-fake-alert

## The platform loop (`nfa_attest`)

1. A platform opens an order: `open_order` with its order id, the merchant's bank, recipient (salted inbox hash or account last 4) and naira amount. The contract can add a unique ₦1–₦999 so the amount alone identifies the order.
2. The buyer pays. The merchant's Teller (any-platform mode) sees the alert, finds the order with `order_for_amount`, proves it locally and calls `submit_proof`, which anyone may call.
3. The order becomes `Verified`. The platform reads it with `is_verified` or gets a signed `payment_verified` webhook, then releases on its own side.
4. The alert's nullifier is spent for **every** platform that uses NFA: that alert can't pay a second order on any of them.

`nfa_attest` holds no funds and has no admin.

## Alert receipts for traders on any platform

A trader proves one alert in the browser at `/verify` and shares `/r/<id>`. The receipt page (or `checkReceipt` in the SDK) re-runs `nfa_verifier.verify` and `nfa_registry.is_valid` against Stellar. A receipt spends nothing on-chain: check `sameAlert` for other receipts made from the same alert. Banks that prove in the browser: TestBank (demo), GTBank and Zenith (beta) credit alerts, and Opay debit alerts. NFA guarantees one payment per signed alert, not per bank transfer; the bank's signature and NFA's key registry are still trusted.

## The reference marketplace loop

1. A merchant posts an ad with USDC locked in `nfa_escrow`.
2. A buyer opens a deal. The contract chooses a unique naira amount (base plus a small random offset: up to 2%, at most ₦999) and a reference.
3. The buyer pays that exact amount by bank transfer. The bank emails the merchant a DKIM-signed credit alert.
4. The proof is made **where the email sits** (the merchant's Teller, or a browser). `release_with_proof` checks it through `nfa_verifier` and `nfa_registry`, and the USDC goes to the buyer.

## Option 1: MCP server (Claude Desktop, any MCP client)

```json
{ "mcpServers": { "no-fake-alert": { "command": "pnpm", "args": ["--silent", "--dir", "/path/to/no-fake-alert", "--filter", "@nofakealert/mcp", "start"] } } }
```

| Tool | Writes? | What it does |
|---|---|---|
| `order_status` | no | A platform order on `nfa_attest`: `payment_proven` (true only after Stellar verified a proof), the unique amount, reference, recipient (masked), expiry. Takes the platform address and the order id or the platform's own order ref |
| `check_receipt` | no | A trader's alert receipt link (`/r/<id>`): re-verifies the proof on Stellar (the receipt store isn't trusted) and reports bank, amount, account digits, time, and whether the same alert was shown to several people |
| `open_order` | yes | Opens an order as the configured key's platform; returns the unique amount to tell the buyer |
| `list_ads` | no | Reference marketplace. Live buy ads: rate (₦ per USDC), limits, available USDC, bank, proof-verified trades, auto-release or manual |
| `deal_status` | no | State, the unique naira amount, reference, deadlines |
| `merchant_summary` | no | Reputation: verified trades, volume, disputes, release times |
| `open_deal` | yes | Takes an ad as a buyer |
| `submit_proof` | yes | Takes an `.eml` **file path**, proves it locally and submits. The email never reaches the model or a server |
| `raise_dispute` | yes | Flags "not received" (bonded) |

Write tools exist only with `NFA_MCP_WRITE=1` and a **testnet** key in `NFA_MCP_SECRET`.

## Option 2: TypeScript SDK (`@nofakealert/sdk`)

- Platforms: `orderIdFor(ref)`, `openOrder`, `submitOrderProof`, `cancelOrder`, `watchOrder`, `orders(net).get / isVerified / verification / stats`, and for webhooks `webhookRegistration(keypair, url)` and `verifyWebhook(secret, rawBody, header)`.
- Marketplace: `openDeal`, `getDeal`, `watchDeal`, `releaseWithProof`, `claimPaid`, `flag`.
- Proving: `proveAlert(eml)` (from `@nofakealert/sdk/prove`, native `bb`).

The SDK maps every contract error to a human message (`humanError`).

## Option 3: from another Soroban contract (`nfa-interface` crate)

`verify_naira_payment(env, verifier, registry, circuit_id, proof, public_inputs, expected)` returns `PaymentFacts` (amount, recipient, time, nullifier and the rest), or a typed `PaymentError`. An example consumer, `nfa_match_fund`, is deployed on testnet: `CB7TTIXHNS56377P7WL77HCMHHEWMMJ2TTQYCEOOWEC7X7N6P5PEIAHK`.

## HTTP API (read-only parts need no key)

Base: https://api-production-01a06e64.up.railway.app

| Endpoint | Purpose |
|---|---|
| `GET /healthz` | The demo desk, sell desk and indexer status |
| `GET /desk` | The hosted demo merchant's ad |
| `GET /events?dealId=` | Indexed contract events for a deal |
| `GET /deals/:id/jobs` | Teller's live progress on a deal |
| `GET /registry/changelog` | Bank key proposals, executions and revocations |
| `GET /rate` | Indicative naira rate (CBN official; display only, never used on-chain) |
| `GET /v1/attest` | The attest contract and its totals |
| `GET /v1/orders/:platform/:orderId` | One order's status and, once verified, the proven facts |
| `POST /v1/webhooks` | Register a webhook: `{platform, url, timestamp, signature}`, signed by the platform's Stellar key. Returns a `whsec_…` secret once. Deliveries carry `nfa-signature: t=…,v1=<HMAC-SHA256>`; check them with `verifyWebhook` |
| `GET /stats/origin` | Which on-chain activity came from our own test addresses and which didn't |
| `POST /testbank/alert` | A DKIM-signed alert from **TestBank**, a fictional test bank, for demos and tests (`kind`: credit or debit) |
| `POST /receipts` | Publish an alert receipt `{circuit, proof, publicInputs}` (base64); stored only if the verifier accepts it. Returns `{id}`; the page is `/r/<id>` |
| `GET /receipts/:id` | The receipt's bytes. Re-check them yourself with the SDK's `checkReceipt`; never trust the stored copy |

## Contracts (testnet)

| Contract | Id |
|---|---|
| nfa_escrow | `CCBNUX6SELQH5PA2XJXGU7XGV64JBS5KQCZIHSBXTRS4GV77NX6OGEJV` |
| nfa_verifier | `CADD6P54E7J6EUXZKF3MCWZZB5ZH7ZXPS6W252SHMOEZFM6U5RBFEHLD` |
| nfa_registry | `CCAGVCWZSVJK7HBS7GTKBGEYH22ZTA7TPUHIDMR76KPRQGW4AVCSQZVF` |
| nfa_arbitration | `CARIBLTWT7QEC3D2K5KIXTOWXI56OYSEOW6KOV7J74ZBKNTEGSPI44YX` |
| nfa_attest | `CDUENQ5PV2FXEGQ5TE4SKNSJWAKNFUMSME2D62MLFACNDAZEIK5TEMMZ` |

## Rules an agent must keep

- **Never send an email's contents anywhere.** Prove locally, then submit only the proof and its public outputs.
- **A screenshot, SMS or pasted text is never proof of payment.** Don't release, or advise releasing, on one.
- **Money moves only through the contracts' rule-based checks.** An agent can explain a deal, but it can't make a release happen without a valid proof.
- **No platform has integrated yet.** The platforms on /platforms are fictional demos; never say a real exchange uses this.
- **Testnet only.** TestBank alerts are demo data. TestBank, GTBank (credit alerts) and Opay (debit alerts) are registered today; banks are added through the registry's timelock.
