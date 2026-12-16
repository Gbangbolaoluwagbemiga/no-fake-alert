# No Fake Alert

**The problem.** Since the big exchanges left naira P2P, Nigerian traders settle with strangers by looking at screenshots and SMS alerts, and the "fake alert" (a Photoshopped transfer, a spoofed bank SMS) robs them every day.
**The fix.** USDC is released only when a zero-knowledge proof of the bank's own DKIM-signed alert email verifies on Stellar. No screenshots, no SMS, no shared bank logins.
**For** Nigerian P2P merchants first, everyday Nigerians buying dollars with a passkey, and any Stellar app that wants to accept a naira bank transfer without trusting anyone.

> Testnet only. TestBank is a fictional bank with a real DKIM key in the on-chain registry, so anyone can run the whole flow without a Nigerian bank account.

**Live:** https://no-fake-alert.vercel.app · API: https://api-production-01a06e64.up.railway.app/healthz

![A forged alert is blocked; the real one is proven and releases USDC](docs/media/deal-released.png)

| | |
|---|---|
| ![Landing](docs/media/landing.png) | ![Proof receipt](docs/media/proof-receipt.png) |

---

## Try it in two minutes (no install)

1. Open **https://no-fake-alert.vercel.app/market** and press **Sign in → Create a new wallet**. That's a passkey smart account (Face ID / fingerprint). No seed phrase, no XLM: our relayer pays the fees.
2. Press **Buy** on *NFA Demo Desk*, pick an amount, confirm with your passkey. The merchant's USDC is now locked for you, and the contract has chosen a unique naira amount (e.g. ₦40,175.00) and a reference.
3. On the deal page press **Try a fake alert**. TestBank sends the merchant a real signed alert with one digit edited. It's stamped **FORGED** and never reaches the chain.
4. Press **Send ₦…**. TestBank emails the desk a genuine signed alert. The desk's Teller checks the DKIM signature, matches your deal by its exact amount, proves the email and calls `release_with_proof`. The USDC lands in your smart account. Measured on the hosted desk: **8.5 s from alert to release** (deal 8).
5. Open **Proof receipt** to see what was proven (bank, exact amount, recipient, reference, time) and what stayed private.

Also try **/testbank**: make a signed alert, check its DKIM signature with WebCrypto, **prove it in your browser** (about 14 s on a laptop), and have the deployed `nfa_verifier` accept the proof. Then try **/merchant**: post your own ad and release a deal by dropping the alert `.eml`.

## How it works

```
bank alert (DKIM-signed email)
   └─▶ Teller (merchant's machine) or the browser: DKIM pre-check → match the open deal by its unique amount
        → Noir circuit proves: signed by the registered bank key, d= and From: pinned, To: = the deal's
          recipient (salted hash), exact amount, reference, date after the deal opened
   └─▶ nfa_escrow.release_with_proof ──▶ nfa_verifier (UltraHonk on Soroban) + nfa_registry (bank keys)
        + global nullifier (each email settles once) ──▶ USDC to the payer stored on the deal
```

**Both-proofs design.** A credit proof alone fails when the seller won't prove; a debit proof alone fails when the money never lands. So: the merchant's **credit alert** releases automatically (Teller); the payer can prove their **debit alert** to start a default timer if the merchant stalls; "not received" is a **bonded dispute** decided by an arbiter, and a late credit proof resolves it instantly. Details: [CLAUDE.md §1.1](CLAUDE.md), [docs/DECISIONS.md](docs/DECISIONS.md).

**Unique amounts.** The contract adds a random ₦1–₦999 to each deal and allows one open deal per (merchant, amount), so a payment is matched even when the bank truncates the narration. The reference is only a secondary check.

**Recipient binding.** Every proof shows who was paid: the signed `To:` address must hash (with a salt only the merchant knows) to the deal's recipient. That stops the self-transfer attack (T30), where a buyer moves the exact amount between their own accounts.

## Run it yourself

```sh
pnpm install
pnpm -r test                                       # TS: SDK, prover, TestBank, Teller, API (30 tests)
cd contracts && cargo test --workspace             # contracts (76 tests incl. a real-proof test)
cd circuits && nargo test --workspace              # circuit (37 tests)
pnpm --filter @nofakealert/web dev                 # web app on :3000, pointed at the hosted API
pnpm --filter @nofakealert/web e2e                 # browser e2e on real testnet (passkeys included)
```

Toolchain (pinned, see [docs/VERSIONS.md](docs/VERSIONS.md)): Rust stable + `wasm32v1-none`, stellar-cli 30.0.1, Node ≥ 22, pnpm 10; for circuits `scripts/install-noir-toolchain.sh` installs nargo 1.0.0-beta.9 and bb 0.87.0 (SHA-256 checked).

- **Full testnet flow from the CLI:** `pnpm --filter @nofakealert/scripts e2e:testnet` creates test identities, buys testnet USDC on the DEX, opens a deal, signs a TestBank alert, proves it natively and releases.
- **Your own API + desk:** `DEMO_MERCHANT_SECRET=… TELLER_SECRET=… pnpm --filter @nofakealert/api start` (testnet keys; the desk funds and provisions itself). Or build `apps/api/Dockerfile`, which is what runs on Railway.
- **Your own Teller:** see the snippet on `/merchant`, or `apps/teller/src/main.ts`. It needs only the scoped teller key.
- **Deploy the contracts:** `scripts/deploy-testnet.sh` (uses the `nfa-deployer` identity by alias).

A one-command `docker compose up` is **not done yet** (see the status table below).

## Contracts and evidence (Stellar testnet)

| Contract | Id |
|---|---|
| nfa_escrow | [`CCXL6WXFEYJA7MQVHLN7CUKN2VGVDQLRUKHNPX3KTGN5VIMUTRCBB4DD`](https://stellar.expert/explorer/testnet/contract/CCXL6WXFEYJA7MQVHLN7CUKN2VGVDQLRUKHNPX3KTGN5VIMUTRCBB4DD) |
| nfa_verifier | [`CDQKPXRZM5H6NMRNN5WBJM3S5RBREXCNK2ZDHGCPXH3LYRWB5IFCWHH3`](https://stellar.expert/explorer/testnet/contract/CDQKPXRZM5H6NMRNN5WBJM3S5RBREXCNK2ZDHGCPXH3LYRWB5IFCWHH3) |
| nfa_registry | [`CDLIJBI3NTT3WIT54ZUHAWQSZ5OIN2RDHPR4MWGBD4WKDF3J4TS3H6Y6`](https://stellar.expert/explorer/testnet/contract/CDLIJBI3NTT3WIT54ZUHAWQSZ5OIN2RDHPR4MWGBD4WKDF3J4TS3H6Y6) |
| nfa_arbitration | [`CDGXE6U4BFKFLLN5STE3M3MIIKLIPPAGJ5T6OU7M2VUJFIOYMX2W7KLU`](https://stellar.expert/explorer/testnet/contract/CDGXE6U4BFKFLLN5STE3M3MIIKLIPPAGJ5T6OU7M2VUJFIOYMX2W7KLU) |
| nfa_match_fund (second app) | [`CANE6EGYGAN6Q5E2SREZNRJX73JSB4HXJ5AKP3LFJAZYGHPCJJNEH2SO`](https://stellar.expert/explorer/testnet/contract/CANE6EGYGAN6Q5E2SREZNRJX73JSB4HXJ5AKP3LFJAZYGHPCJJNEH2SO) |

| Flow | Transaction |
|---|---|
| First real TestBank proof verified on-chain (Gate 1) | [`91fce226…2500`](https://stellar.expert/explorer/testnet/tx/91fce226a713ac61bda6a5ab0ba913cbf909830f0c259c43ed370a2522332500) |
| Scripted buy flow: `release_with_proof` | [`21fb234c…cb87`](https://stellar.expert/explorer/testnet/tx/21fb234cde1a2fc02e028ae9553ea132a64268d39969aaf7fc326f69edbecb87) |
| Hosted desk release, browser e2e | [`68f5497c…e588`](https://stellar.expert/explorer/testnet/tx/68f5497c529d40108502de27fdce31206edda446d73fe9d8f30ca883fa1fe588) |
| **Real-bank proof** | **not yet:** waits on the Gate 0 header check of a real GTBank/Opay alert |

More in [docs/EVIDENCE.md](docs/EVIDENCE.md).

## Threat model

37 attacks, each with the test that defends it, in [docs/THREAT_MODEL.md](docs/THREAT_MODEL.md). 31 are fully tested, 5 are partial (one named piece still pending, e.g. the debit circuit or multisig) and 1 is pending (T19, KYC name match). Highlights:

| # | Attack | Defence | Status |
|---|---|---|---|
| T1/T3 | Screenshot, or a real alert with one digit edited | Only DKIM-signed proofs move money; edits break the signature (blocked live in the e2e) | tested |
| T7 | Same email used twice | Global nullifier in `nfa_verifier`, shared by every consumer contract | tested |
| T20 | Inbox data leak | Proving is local; e2e asserts no request carries email bytes | partial: proofs are non-ZK UltraHonk today (D-001) |
| T21 | Prompt injection against Teller | The release path has no LLM; email text is never an instruction | tested |
| T22 | Relayer abuse | Function allowlist, per-IP/account/deal limits, fee cap | tested |
| T27 | Alert signed by amazonses/sendgrid | Only a bank-owned `d=` is accepted | tested |
| T30 | Self-transfer between the buyer's own accounts | Proof binds the recipient's salted inbox hash | tested |
| T32 | Teller key stolen | It can only heartbeat and flag; never move funds | tested |

## Benchmarks (measured, [docs/BENCHMARKS.md](docs/BENCHMARKS.md))

| | |
|---|---|
| Circuit | 223,576 UltraHonk gates (header-only, RSA-2048) |
| Native proof (Teller, `bb` 0.87) | 2.3 s on an M-series Mac; about 5.4 s on the Railway container |
| Browser proof (bb.js, 8 threads, Chromium) | 13.8 s end to end |
| On-chain `release_with_proof` | 62.8M CPU instructions (15.7% of the tx limit); 0.357 XLM fee |
| Alert → USDC released (hosted desk) | 8.5 s |

## Bank support

| Bank | Status |
|---|---|
| TestBank (fictional) | Supported on testnet: RSA-2048, header-only, `ToAddress` binding |
| GTBank, Opay, Kuda, Moniepoint, Access, Zenith, UBA, First Bank, PalmPay | Not verified yet: each needs a real alert's DKIM header checked (bank-owned `d=`, `h=` covering from/to/subject/date, no `l=`) |

See [docs/BANKS.md](docs/BANKS.md).

## What's real, what's mocked, what's not done

**Real:** the four contracts on testnet; Noir proofs of DKIM-signed emails verified on Soroban; Circle testnet USDC; passkey smart accounts (Stellar Smart Account Kit / OpenZeppelin accounts) with sponsored fees; in-browser and native proving; Teller's rule-based pipeline; the hosted desk and API; 7 Playwright tests that drive all of this on testnet, in parallel, against the production deployment.

**Mocked or demo-only:**
- **TestBank** is fictional. Its signing key is a public test key (D-006), so anyone can sign TestBank alerts; that's the point of a test bank.
- **The demo desk** holds its merchant and Teller keys on the server, because it's a hosted demo of a fictional bank account. A real merchant runs Teller on their own machine with only the scoped teller key.
- **The faucet** buys testnet USDC on the testnet DEX (D-011).

**Limits:**
- The bank key registry is trusted but transparent: timelocked additions, events, immediate revoke. Its admin is a single testnet key; multisig is planned for mainnet.
- Auto-release needs email alerts.
- Bank templates need upkeep when banks change their emails.
- Disputes involve a human arbiter.
- The verifier checks non-hiding proofs (D-001).

**Not done yet (honest):**
- A real-bank template and proof, which waits on Gate 0.
- The debit circuit, so payer protection works in the contract but not yet in the UI.
- The KYC name match (T19).
- The dispute and arbiter console UI.
- The MCP server, the "Pay with Naira" checkout widget and its demo consumer app.
- `docker compose up`, Pidgin English, the PWA, the Registry verified-source badge, Telegram for Teller.

Progress is tracked in [PROGRESS.md](PROGRESS.md).

## For developers

- **Rust:** `nfa-interface`, with `verify_naira_payment(env, verifier, registry, circuit, proof, inputs, expected)`. Example: [contracts/nfa-interface/README.md](contracts/nfa-interface/README.md).
- **TypeScript:** `@nofakealert/sdk` ([packages/sdk](packages/sdk)) provides typed clients generated from the contracts, readers, `humanError()` and formatting.
- **Prover:** `@nofakealert/prover` (Node + `@nofakealert/prover/browser`) turns an `.eml` into circuit inputs and proves it natively or with bb.js.
- **API:** `/desk`, `/testbank/pay`, `/testbank/alert`, `/deals/:id/jobs`, `/faucet`, `/relayer`, `/stats/offchain` ([apps/api](apps/api)).

## Repository

`contracts/` (Soroban: escrow, registry, verifier, arbitration, interface) · `circuits/` (Noir) · `packages/` (sdk, prover, bank-templates) · `apps/` (web, api, teller, testbank) · `scripts/` (deploy, e2e) · `docs/`.

Built for **Stellar Hacks: Full Orbit** by Gbangbola Oluwagbemiga Philip, founder of SecureFlow (winner, Scaffold Stellar Hackathon 2025) and organiser of a Lagos community meetup. Licence: Apache-2.0.
