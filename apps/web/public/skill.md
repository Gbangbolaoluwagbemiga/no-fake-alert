---
name: no-fake-alert
description: Check whether a Nigerian naira bank transfer really happened, and settle USDC on Stellar only when it did. Use it to read naira↔USDC ads and deals, open a deal, prove a bank alert email (.eml) locally and submit the proof, or verify a payment inside another Soroban contract. Stellar testnet.
---

# No Fake Alert, for agents

No Fake Alert releases USDC only when a proof (Noir/UltraHonk) of the bank's own DKIM-signed alert email verifies on Stellar. A screenshot or an SMS can't release anything. The proof shows:
- the bank's registered key signed the email;
- the exact naira amount;
- the recipient (a salted hash of the `To:` address);
- the time.

The email itself is proven where it sits and never sent anywhere; the chain sees only the proof and its public outputs. Proofs are zero-knowledge UltraHonk (`UltraKeccakZKFlavor`, bb 6.1.0): they reveal nothing about the email beyond the public outputs. The upstream zero-knowledge verifier code is unaudited; say so if you describe it.

Network: **Stellar testnet**. App: https://no-fake-alert.vercel.app. Source: https://github.com/Gbangbolaoluwagbemiga/no-fake-alert

## The one loop

1. A merchant posts an ad with USDC locked in `nfa_escrow`.
2. A buyer opens a deal. The contract chooses a unique naira amount (base plus ₦1–₦999) and a reference.
3. The buyer pays that exact amount by bank transfer. The bank emails the merchant a DKIM-signed credit alert.
4. The proof is made **where the email sits** (the merchant's Teller, or a browser). `release_with_proof` checks it through `nfa_verifier` and `nfa_registry`, and the USDC goes to the buyer.

## Option 1: MCP server (Claude Desktop, any MCP client)

```json
{ "mcpServers": { "no-fake-alert": { "command": "pnpm", "args": ["--silent", "--dir", "/path/to/no-fake-alert", "--filter", "@nofakealert/mcp", "start"] } } }
```

| Tool | Writes? | What it does |
|---|---|---|
| `list_ads` | no | Live buy ads: rate (₦ per USDC), limits, available USDC, bank, proof-verified trades, auto-release or manual |
| `deal_status` | no | State, the unique naira amount, reference, deadlines |
| `merchant_summary` | no | Reputation: verified trades, volume, disputes, release times |
| `open_deal` | yes | Takes an ad as a buyer |
| `submit_proof` | yes | Takes an `.eml` **file path**, proves it locally and submits. The email never reaches the model or a server |
| `raise_dispute` | yes | Flags "not received" (bonded) |

Write tools exist only with `NFA_MCP_WRITE=1` and a **testnet** key in `NFA_MCP_SECRET`.

## Option 2: TypeScript SDK (`@nofakealert/sdk`)

`openDeal`, `getDeal`, `watchDeal`, `releaseWithProof`, `claimPaid`, `flag`, and `proveAlert(eml)` (from `@nofakealert/sdk/prove`, native `bb`). The SDK maps every contract error to a human message (`humanError`).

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
| `POST /testbank/alert` | A DKIM-signed alert from **TestBank**, a fictional test bank, for demos and tests |

## Contracts (testnet)

| Contract | Id |
|---|---|
| nfa_escrow | `CCNJTA6N7TOYG2BHY72F2DBQZKJZLIMTUHMULSLTS66JBQ7ZPVYFW3Q6` |
| nfa_verifier | `CADD6P54E7J6EUXZKF3MCWZZB5ZH7ZXPS6W252SHMOEZFM6U5RBFEHLD` |
| nfa_registry | `CCAGVCWZSVJK7HBS7GTKBGEYH22ZTA7TPUHIDMR76KPRQGW4AVCSQZVF` |
| nfa_arbitration | `CAZJPYNKPPNJUBDRY6NQQQDJNP6H5QROMOHCE6CSJZS73C4GEMDIVAS2` |

## Rules an agent must keep

- **Never send an email's contents anywhere.** Prove locally, then submit only the proof and its public outputs.
- **A screenshot, SMS or pasted text is never proof of payment.** Don't release, or advise releasing, on one.
- **Money moves only through the contracts' rule-based checks.** An agent can explain a deal, but it can't make a release happen without a valid proof.
- **Testnet only.** TestBank alerts are demo data. Only TestBank is registered today; real banks are added through the registry's timelock.
