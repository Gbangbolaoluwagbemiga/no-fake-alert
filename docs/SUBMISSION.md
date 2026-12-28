# No Fake Alert: DoraHacks submission text

## One line

Proof of naira payment for every P2P platform: a zero-knowledge proof of the bank's own DKIM-signed alert, verified on Stellar, marks an order paid. One alert pays one order, on every platform. A screenshot or a spoofed SMS can't produce one.

## In five beats

**Open. Pay. Prove. Paid. Never twice.** A platform opens an order; the buyer pays by ordinary bank transfer; the merchant's Teller proves the bank's DKIM-signed alert in zero knowledge; the order is verified on Stellar, 11 s after the alert in our recorded run; and that alert can never pay another order, on any platform. About ₦219 (≈ $0.16) in network fees per verified order, measured on testnet and priced at CoinGecko's XLM rate on 2026-12-21 (an estimate).

## Why Stellar, why now

Protocol 25 (X-Ray) added BN254 and Poseidon host functions that "enable efficient on-chain verification of zk-SNARK proofs" ([SDF](https://stellar.org/blog/developers/announcing-stellar-x-ray-protocol-25)), under SDF's model of "[Open by Default, Private When Needed](https://stellar.org/blog/ecosystem/blockchain-compliance)". NFA is that model applied to a Nigerian bank payment. The ledger shows that an order was paid an exact amount, to the right merchant, after it opened. The email, the sender and the balance never leave the merchant's machine. Our pinned verifier checks the Noir proof with those BN254 host functions.

## The problem

Since Binance ended naira services in 2024, naira↔USDC trades settle between strangers on smaller P2P platforms, OTC desks, Telegram and WhatsApp. On most of them a merchant checks a screenshot or an SMS, under pressure, and releases. The "fake alert" (a forged transfer screenshot, a spoofed bank SMS) is the everyday scam that follows: in a test-trading study by Breet, "over 45 percent" of traders were sent a fake screenshot ([BusinessDay](https://businessday.ng/bd-weekender/article/the-common-problems-with-p2p-inside-breets-new-report-on-nigerias-crypto-cashout-reality/), 2025-12-13; indicative, since Breet sells a competing service and gives no sample size). Each platform fights it alone, with support agents and appeals.

## What's new

Nigerian banks sign their alert emails with DKIM. NFA proves, in zero knowledge, "this email was signed by the bank's registered key, credits exactly ₦50,248.00, to this merchant's inbox and account, after the order opened", and reveals nothing else from the inbox. `nfa_verifier` checks the proof on Soroban (UltraHonk, about 82M CPU, 21% of a transaction's limit).

- **Proof of payment as a public service, not another exchange.** A platform keeps its users, order book and escrow. It opens an order on `nfa-attest` (an API call), and gets `payment_verified` on-chain plus a signed webhook when the merchant's alert is proven. The contract holds no funds and has no admin.
- **What no single platform can build alone.** Each proven alert's nullifier is spent in one set shared across platforms: an alert that paid an order on one platform is refused on every other one. And while one platform has an order open to a merchant for ₦50,248, no platform can open a look-alike for the same merchant and amount.
- **Teller, the agent that does what a person can't.** It runs on the merchant's machine, watches the bank inbox around the clock, rejects forgeries at the DKIM check, turns each genuine alert into a zero-knowledge proof in seconds, and submits it for the matching order on whichever platform opened it. Its key can't move funds, so a stolen Teller key steals nothing. The money path is fixed rules, with no LLM in it.
- **The reference app proves the full design.** NFA's own USDC marketplace runs both proofs (the merchant's credit releases; the buyer's debit starts a default timer), bonded "not received" disputes with an arbiter, and late credits that resolve disputes automatically. A second app, the Naira Match Fund, uses the same `verify_naira_payment()` crate.

## Who pays

First buyer: **naira P2P platforms and OTC desks**, which carry the cost of fake alerts in losses, appeals and support staff. One integration (open an order, read one result) replaces the manual check for all their merchants. Merchants trading off-platform can run Teller themselves. Pricing is proposed, not live, and **no platform has agreed to integrate yet**: the platforms in the demo are fictional ([BUSINESS.md](BUSINESS.md)).

## Try it (no Nigerian bank account, no wallet)

1. Open https://no-fake-alert.vercel.app/platforms. Two **fictional** platforms list the same merchant.
2. On Demo Platform A, **Open order**. The contract picks a unique amount and a reference.
3. **Send a forged alert**: Teller rejects it at the DKIM check; nothing reaches the chain.
4. **Get test naira**, then **Send ₦… from TestBank**: the order amount comes out of your TestBank balance. You upload nothing, because a buyer's receipt can be faked: TestBank emails its signed alert straight to the merchant, and **See the email** opens it. TestBank is a fictional bank whose DKIM key is in the on-chain registry. The merchant's Teller proves the alert; the order turns *Payment proven*; the platform receives a signed webhook, confirms on-chain and releases.
5. **Reuse the alert on Demo Platform B**: the contract refuses it ("This alert was already used.").
6. Optional: on Demo Platform B, pick the **NFA Cloud Desk** merchant. Its Teller runs as its own cloud service and proves that merchant's orders on any platform.

The reference marketplace is at https://no-fake-alert.vercel.app/market (a passkey wallet, sponsored fees, USDC in about 10 seconds). Or prove an alert in your own browser at https://no-fake-alert.vercel.app/testbank.

## Check every claim

| Claim | Check |
|---|---|
| A platform order verified by a ZK proof of a bank email on Stellar | [tx 198eb569](https://stellar.expert/explorer/testnet/tx/198eb5692ee81f97114be77b7190d976fb924cf0af1e8131c96badb19c6f0142); the reuse on a second platform and the look-alike amount are refused (`pnpm --filter @nofakealert/scripts e2e:attest`) |
| ZK proof releases USDC in the reference escrow | [tx e640bb53](https://stellar.expert/explorer/testnet/tx/e640bb53f0f8fad739a8e7b6600037e0a3eabc03cbae8e92c8dd6286dc5b35d7) |
| Disputes: bonded flag, arbiter ruling | [tx 600a0dc6](https://stellar.expert/explorer/testnet/tx/600a0dc6b47d2f03ac94683bf5aa9569af245ced05016b6afeae4282eaca3517) |
| A late genuine credit closes a dispute | [tx 4fb9a521](https://stellar.expert/explorer/testnet/tx/4fb9a521f197ac0c3cbf7f449703854e0237e07d3922efaa9900a24eeb2684ed) |
| A second app on the same proof | [tx b2b8e0b4](https://stellar.expert/explorer/testnet/tx/b2b8e0b4a14074121d04ff08ac2abf20ad81d81a5a2fc7561e837c8f6b5549a4) |
| Admin changes need two of three signers | [tx a1a02eb3](https://stellar.expert/explorer/testnet/tx/a1a02eb3bec653a1f5a01402b594c2f9594fccb7d189f62c995c3182cf0e0d58) |
| Deployed wasm equals the source (all six contracts: v0.7.0 for escrow and arbitration, v0.5.0 for nfa-attest, v0.4.2 for the rest) | `gh attestation verify`, or `scripts/verify-wasm.sh` |
| Every hash in the docs is real | `pnpm --filter @nofakealert/scripts verify-claims` (runs in CI) |

All transactions are listed in [EVIDENCE.md](EVIDENCE.md).

## Tested

- 55 threat-model rows, each naming the test that covers it, seven with a stated limit, plus one known limit with no defence in code, T56 ([THREAT_MODEL.md](THREAT_MODEL.md)).
- 120 contract tests, including a 2,000-case property run and a real proof through the real verifier for both the escrow and `nfa-attest`.
- 63 circuit tests, including every forgery we could think of: an edited digit, the wrong key, appended text, duplicate headers, a shared email-service signature, a self-transfer.
- 334 TypeScript tests, including Teller's any-platform mode, webhook signing and the SSRF guard on webhook URLs.
- 40 Playwright browser tests against the production site with escrow v0.7.0 (35 on real testnet, one with a stubbed API, four page-only): platforms, buy, sell, disputes, passkeys, onboarding, receipt, PWA, agents.

## What's real and what isn't

- **Testnet only.**
- **No outside users yet.** Every order, deal and proof so far came from our own demo desk, demo platforms and test scripts. /stats shows them apart.
- **No platform has integrated.** The two on /platforms are fictional, run by our API.
- **TestBank is fictional,** so anyone can run the flow. The site signs a TestBank alert for whatever you type: the signature check and the proof are real, the payment isn't, and TestBank receipts are labelled demo. GTBank is the first real bank: its DKIM key (RSA-1024) and its credit circuit (a body proof, since GTBank's subject carries no amount) are registered on testnet, and a real ₦119 GTBank transfer was proven from GTBank's own signed alert and verified on Stellar testnet ([`f48f8dce…4b83`](https://stellar.expert/explorer/testnet/tx/f48f8dceb49974b2ac54f1904038528e7096034f9030f343bdd76f5c430b4b83)). A second real transfer (₦639) released 0.1 USDC from an escrow deal through `release_with_proof`, by Teller with no human involved ([`96226d8b…e26b`](https://stellar.expert/explorer/testnet/tx/96226d8b4b3de23dad9ac21b17efdd0af89169548f4a4e1f570ae245a511e26b)).
- **Opay: two real claims, and five real bank transfers in all.** A real ₦208 Opay debit alert was proven and accepted by the escrow on testnet ([`1ee14a27…f01e`](https://stellar.expert/explorer/testnet/tx/1ee14a272cf858030bcb2f011998db8564b1a8da18889bf464f18092808bf01e)). The builder made both transfers. GTBank's credit alert for the same transfer then released the USDC ([`1e528c54…4236`](https://stellar.expert/explorer/testnet/tx/1e528c54bfc900bb09c73d504303dda590ddf1fae1fc6f7c309c7c6b5d7d4236)). A second transfer, ₦1,025, did the same on the current escrow ([`7b5997f9…656f`](https://stellar.expert/explorer/testnet/tx/7b5997f9ecabca0347a61fbb2aaf62fdd74781bebcefa60138eafb08d6ff656f), then [`a774c876…21f1`](https://stellar.expert/explorer/testnet/tx/a774c876ffb5b6329754ba7b1db44e49f50df9680219ac20d44cad27a3ce21f1)). The fifth transfer, ₦938, paid a /platforms order with GTBank's credit alert ([`bb4d38d4…087a`](https://stellar.expert/explorer/testnet/tx/bb4d38d43577cecc25f9e60a91becd0053d7aad74a2973ce66e1c4f5812e087a)).
- **Zenith Bank is in beta.** We built its circuit from one real money-received alert and registered Zenith's key on testnet. That alert's proof passes the live verifier and registry (a read-only check), but no real Zenith transfer has paid an order yet.
- **Access Bank is an earlier beta.** Anyone can load a money-received alert, make the proof and have Stellar check it. It comes from published samples, not a real alert, and no Access key is registered, so it can't pay an order or a deal.
- **KYC:** the demo offers a labelled mock. Didit's real ID check (document and liveness) is connected and opens from the deal page, but no check has been completed through it yet.
- **The ZK verifier code is unaudited.** It's newer than the upstream audit; each circuit records its proof system, so it can be swapped through the timelock.
- **No merchant or platform feedback yet.** We quote none.

## Team

Gbangbola Oluwagbemiga Philip: founder of SecureFlow, winner of the Scaffold Stellar Hackathon 2025, and runs a Lagos community meetup.

## Links

- Live app: https://no-fake-alert.vercel.app (platforms: /platforms)
- API health: https://api-production-01a06e64.up.railway.app/healthz
- Demo script: [DEMO.md](DEMO.md)
- Architecture: [ARCHITECTURE.md](ARCHITECTURE.md)
- For agents: https://no-fake-alert.vercel.app/skill.md
