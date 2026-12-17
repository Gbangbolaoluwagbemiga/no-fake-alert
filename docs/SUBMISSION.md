# No Fake Alert: DoraHacks submission text

## One line

Proof of naira payment on Stellar: a zero-knowledge proof of the bank's own DKIM-signed alert email, verified by a Soroban contract, releases USDC. A screenshot or a spoofed SMS can't move anything.

## The problem

Since Binance ended naira services in 2024, naira↔USDC trades settle between strangers on Telegram, WhatsApp and smaller P2P platforms. The seller checks a screenshot or an SMS, under pressure, and releases. The "fake alert" (a forged transfer screenshot, a spoofed bank SMS) is the everyday scam that follows.

## What's new

Nigerian banks sign their alert emails with DKIM. NFA proves, in zero knowledge, "this email was signed by the bank's registered key, credits exactly ₦50,248.00, to this merchant's inbox and account", and reveals nothing else from the inbox. `nfa_verifier` checks the proof on Soroban (UltraHonk, about 82M CPU, 21% of a transaction's limit), and the escrow releases.

- **Both proofs, plus a bond.** The merchant's credit alert releases at once. The buyer's debit alert starts a default timer. A "not received" flag costs a bond and goes to an arbiter. Late genuine credits resolve disputes automatically.
- **Teller.** An agent on the merchant's own machine watches the inbox, proves each alert locally and releases. The alert never leaves the machine. The release path has no LLM; Teller's key can only send heartbeats and raise bonded flags.
- **A building block, not just a marketplace.** `verify_naira_payment()` (Rust crate) and `@nofakealert/sdk` let any Stellar contract accept a naira bank transfer. The second app, the Naira Match Fund, uses it to unlock matched donations when a school proves it received a naira transfer.

## Who pays

A Nigerian P2P USDC merchant: a person or small desk selling USDC to strangers many times a day, who loses the whole trade when a fake alert works. NFA removes their manual check, the slowest and riskiest step of each trade. Pricing is proposed, not live ([BUSINESS.md](BUSINESS.md)).

## Try it (no Nigerian bank account needed)

1. Open https://no-fake-alert.vercel.app/market. A passkey creates a smart wallet; fees are sponsored.
2. Take the demo desk's ad. Press **Try a fake alert**: it's stamped FORGED and never reaches the chain.
3. Press **Pay with TestBank**. TestBank is a fictional bank whose DKIM key is in the on-chain registry. The desk's Teller proves the alert and USDC lands in your wallet in about 10 seconds.
4. Open the proof receipt: what was proven, what stayed private, and the transaction.

Or prove an alert in your own browser at https://no-fake-alert.vercel.app/testbank and watch the deployed verifier accept it.

## Check every claim

| Claim | Check |
|---|---|
| ZK proof of a bank email verified on Stellar, USDC released | [tx 63727d71](https://stellar.expert/explorer/testnet/tx/63727d71f8f17c738bbac2f87dafa77c1eaa53d7bfd05e54cbb050e30d610a3b) |
| Disputes: bonded flag, arbiter ruling | [tx 7b0f94ed](https://stellar.expert/explorer/testnet/tx/7b0f94edc6bdfedbb3ff0e46776683c41d5dbcab3c94e05569a15ea4ed8a3fba) |
| A late genuine credit closes a dispute | [tx ef90f893](https://stellar.expert/explorer/testnet/tx/ef90f893ac9dabee24ff5ad7121342fc504bebf01d941608d5c85dce3ff0644d) |
| A second app on the same proof | [tx b2b8e0b4](https://stellar.expert/explorer/testnet/tx/b2b8e0b4a14074121d04ff08ac2abf20ad81d81a5a2fc7561e837c8f6b5549a4) |
| Admin changes need two of three signers | [tx a1a02eb3](https://stellar.expert/explorer/testnet/tx/a1a02eb3bec653a1f5a01402b594c2f9594fccb7d189f62c995c3182cf0e0d58) |
| Deployed wasm equals the source | `scripts/verify-wasm.sh v0.4.2` |
| Every hash in the docs is real | `pnpm --filter @nofakealert/scripts verify-claims` (runs in CI) |

All transactions are listed in [EVIDENCE.md](EVIDENCE.md).

## Tested

- 96 contract tests, including one per threat-model row (37 rows, [THREAT_MODEL.md](THREAT_MODEL.md)) and a 2,000-case property run.
- 37 circuit tests, including every forgery we could think of: an edited digit, the wrong key, appended text, duplicate headers, a shared email-service signature, a self-transfer.
- 128 TypeScript tests.
- 20 Playwright tests that drive the production site on testnet: buy, sell, disputes, passkeys, onboarding, receipt, PWA, agents.

## What's real and what isn't

- **Testnet only.**
- **TestBank is fictional,** so anyone can run the flow. A real-bank template (GTBank, Opay) waits on checking a real alert's DKIM headers. Until then, the real-bank proof is not done.
- **KYC is a labelled mock.**
- **The ZK verifier code is unaudited.** It's newer than the upstream audit; each circuit records its proof system, so it can be swapped through the timelock.
- **Built and tested but not yet run live** (they need owner credentials): Telegram, WhatsApp, the Gmail API inbox, a CCTP burn from Sepolia.
- **No merchant feedback yet.** We quote none.

## Team

Gbangbola Oluwagbemiga Philip: founder of SecureFlow, winner of the Scaffold Stellar Hackathon 2025, and runs a Lagos community meetup.

## Links

- Live app: https://no-fake-alert.vercel.app
- API health: https://api-production-01a06e64.up.railway.app/healthz
- Demo script: [DEMO.md](DEMO.md)
- Architecture: [ARCHITECTURE.md](ARCHITECTURE.md)
- For agents: https://no-fake-alert.vercel.app/skill.md
