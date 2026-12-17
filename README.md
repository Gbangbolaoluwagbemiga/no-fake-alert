# No Fake Alert

**The problem.** Since the big exchanges left naira P2P, Nigerian traders settle with strangers by looking at screenshots and SMS alerts, and the "fake alert" (a Photoshopped transfer, a spoofed bank SMS) robs them every day.
**The fix.** USDC is released only when a zero-knowledge proof (Noir, UltraHonk) of the bank's own DKIM-signed alert email verifies on Stellar. No screenshots, no SMS, no shared bank logins.
**For** Nigerian P2P merchants first, everyday Nigerians buying dollars with a passkey, and any Stellar app that wants to accept a naira bank transfer without trusting anyone.

> Testnet only. TestBank is a fictional bank with a real DKIM key in the on-chain registry, so anyone can run the whole flow without a Nigerian bank account.

**Live:** https://no-fake-alert.vercel.app · API: https://api-production-01a06e64.up.railway.app/healthz

### Check every claim yourself

| Claim | How to check it |
|---|---|
| A zero-knowledge proof of a DKIM-signed bank email is verified **on Stellar** | [tx 21c5651d](https://stellar.expert/explorer/testnet/tx/21c5651dfa05d6682a6e7c11e664a2f1025bdb9cd4779622c846f05f6f91dbbe) calls `nfa_verifier`, whose circuits are registered as `UltraHonkKeccakZk` (read it: `circuit --circuit_id tb_credit`). Or prove one in your own browser at [/testbank](https://no-fake-alert.vercel.app/testbank) (6–15 s) and watch the deployed verifier accept it |
| A proven credit alert releases USDC with no human involved | [tx 21c5651d](https://stellar.expert/explorer/testnet/tx/21c5651dfa05d6682a6e7c11e664a2f1025bdb9cd4779622c846f05f6f91dbbe), or do it yourself in two minutes (below) |
| A forged alert (one digit edited) can't release anything | Press **Try a fake alert** on any deal, or flip **Tamper** on [/testbank](https://no-fake-alert.vercel.app/testbank) |
| Disputes, default release and late-credit resolution run on-chain | The transaction for each flow is in [Contracts and evidence](#contracts-and-evidence-stellar-testnet) |
| The bank key is in an on-chain registry with a timelock | [`nfa_registry`](https://stellar.expert/explorer/testnet/contract/CDLIJBI3NTT3WIT54ZUHAWQSZ5OIN2RDHPR4MWGBD4WKDF3J4TS3H6Y6) and the change log at [/banks](https://no-fake-alert.vercel.app/banks) |
| Every hash and contract in these docs is real | `pnpm --filter @nofakealert/scripts verify-claims` checks every transaction hash cited in the docs (all succeeded on testnet), every contract ID and the live URLs. It runs in CI |

**Who pays and why they'd switch:** a Nigerian P2P USDC merchant stops checking alerts by hand and stops losing trades to forged screenshots. The pricing is proposed, not live. See [docs/BUSINESS.md](docs/BUSINESS.md).

### What's built, by tier

**Core: the one loop.** A forged alert can't release anything. A real bank-signed alert is proven, the proof is verified on Soroban, and `release_with_proof` pays the buyer.

| Feature | Status | Checked by |
|---|---|---|
| Forged alert (one digit edited) is stamped FORGED and never reaches the chain | Live on testnet | e2e `testbank.spec` (T1/T3), `deal.spec` |
| Real alert → zero-knowledge proof on the merchant's machine → `release_with_proof` → USDC to the buyer, 9–12 s on the hosted desk | Live on testnet | [tx 21c5651d](https://stellar.expert/explorer/testnet/tx/21c5651dfa05d6682a6e7c11e664a2f1025bdb9cd4779622c846f05f6f91dbbe), e2e `deal.spec` |
| The same proof made in your browser and accepted by `nfa_verifier` | Live on testnet | e2e `testbank.spec` (T20), [/testbank](https://no-fake-alert.vercel.app/testbank) |

**Key supporting features: what makes the loop safe to trust.**

| Feature | Status | Checked by |
|---|---|---|
| Payer protection: a debit proof, then default release if the merchant stalls | Live on testnet | [tx 765ed298](https://stellar.expert/explorer/testnet/tx/765ed29887e2d24a3877247f9368d8210baad7d04757054a5347407c27e2a4c2) (debit proof), default release [tx 5862b02e](https://stellar.expert/explorer/testnet/tx/5862b02e3542f92cf60919daa8916aebf2c13f8653651216f7207c3db81a4e43) (v2), e2e `dispute.spec` |
| Bonded "not received" disputes, an arbiter ruling with a session-ID check, late credit auto-resolving | Live on testnet | [tx 6943c41e](https://stellar.expert/explorer/testnet/tx/6943c41ef956faded068c82838236322c46e021423adc5a8dc5bea68e8b6e7c9) (ruling), [tx 3dc18c55](https://stellar.expert/explorer/testnet/tx/3dc18c55695271998f57d3bf1dbf72c50890b62b8eb5224875811b926c884d5b) (late credit), e2e `dispute.spec` ×2 |
| Teller: watches a folder or IMAP inbox, proves locally, releases, sends heartbeats, auto-flags | Live (hosted desk); IMAP tested against a real mail server in CI | `apps/teller` (31 tests + 4 IMAP) |
| Bank key registry with a timelock and immediate revoke | Live on testnet | [`nfa_registry`](https://stellar.expert/explorer/testnet/contract/CDLIJBI3NTT3WIT54ZUHAWQSZ5OIN2RDHPR4MWGBD4WKDF3J4TS3H6Y6), [/banks](https://no-fake-alert.vercel.app/banks) |
| Merchant onboarding: one alert proven end to end before ads unlock | Live | e2e `merchant.spec`, `onboarding.spec` |
| `verify_naira_payment()` (Rust crate) and `@nofakealert/sdk` | Live on testnet | the match fund's [tx ee77acc0](https://stellar.expert/explorer/testnet/tx/ee77acc0dbf15bacd32e2aa5d5d406e185604e40d5d18f1c681a8066a24abe37); SDK 11 tests |

**Also built.**

| Feature | Status | Checked by |
|---|---|---|
| Sell USDC (the desk pays naira and proves its debit; you prove your credit) | Live on testnet | [tx f1a9e5ab](https://stellar.expert/explorer/testnet/tx/f1a9e5ab4315bfc2fa1927c74a918f750cf888f85d9effce3f94bd832c2ae98e), e2e `sell.spec` |
| Naira Match Fund, a second app on the same proof, with the Pay-with-Naira widget | Live on testnet | e2e `fund.spec`, checkout 7 tests |
| PDF proof receipt; installable PWA with per-deal push; Pidgin English | Live | e2e `receipt`, `pwa`, `i18n`. The Pidgin strings await a native speaker's review |
| Indicative naira rate (CBN official, display only) | Live | API `rate` tests |
| MCP server; `skill.md` and `llms.txt` for agents | Built and tested; the files are live | MCP 7 tests, e2e `agents.spec` |
| Bank template kit (`nfa template test`) | Built and tested; runs locally | 8 tests, [ADD_A_BANK](docs/ADD_A_BANK.md) |
| KYC-backed name match | **Mock provider (labelled MOCK)**; Didit needs an API key | API tests |
| Teller's Telegram chat (rule-based commands; the LLM only talks) | Built and tested; **needs the owner's bot token** to run live | Teller tests |

**Not done:** a real-bank template and proof (Gate 0, owner), EURC/USDT0, staking tiers, CCTP deposits, WhatsApp, and the Registry verified-source badge.

![A forged alert is blocked; the real one is proven and releases USDC](docs/media/deal-released.png)

| | |
|---|---|
| ![Landing](docs/media/landing.png) | ![Proof receipt](docs/media/proof-receipt.png) |

---

## Try it in two minutes (no install)

1. Open **https://no-fake-alert.vercel.app/market** and press **Sign in → Create a new wallet**.
   - That's a passkey smart account (Face ID or fingerprint): no seed phrase, no XLM.
   - Our relayer pays the fees.
2. Press **Buy** on *NFA Demo Desk*, pick an amount, confirm with your passkey.
   - The merchant's USDC is now locked for you.
   - The contract has chosen a unique naira amount (e.g. ₦40,175.00) and a reference.
3. On the deal page press **Try a fake alert**.
   - TestBank sends the merchant a real signed alert with one digit edited.
   - It's stamped **FORGED** and never reaches the chain.
4. Press **Send ₦…**. TestBank emails the desk a genuine signed alert, and the desk's Teller:
   - checks the DKIM signature;
   - matches your deal by its exact amount;
   - proves the email and calls `release_with_proof`.

   The USDC lands in your smart account. Measured on the hosted desk: **8.5 s from alert to release**.
5. Open **Proof receipt** to see what was proven (bank, exact amount, recipient, reference, time) and what was never sent or published.

**Also try:**
- **Sell USDC** (the switch on /market). You lock USDC, and the desk pays your TestBank demo account and proves its debit alert on-chain. Then either:
  - you release by hand, or by proving your *own* credit alert in the browser; or
  - you flag "not received" and both sides post bonds for an arbiter.
- **/testbank:**
  1. Sign an alert.
  2. Check its DKIM signature with WebCrypto.
  3. **Prove it in your browser** (about 14 s).
  4. Watch the deployed `nfa_verifier` accept it.
- **/merchant:** post your own ad and release by dropping the alert `.eml`.
- **/fund:** the Naira Match Fund, a second app on the same proof.
- **/arbiter:** the dispute console.

## How it works

```
bank alert (DKIM-signed email)
   └─▶ Teller (merchant's machine) or the browser: DKIM pre-check → match the open deal by its unique amount
        → Noir circuit proves: signed by the registered bank key, d= and From: pinned, To: = the deal's
          recipient (salted hash), exact amount, reference, date after the deal opened
   └─▶ nfa_escrow.release_with_proof ──▶ nfa_verifier (UltraHonk on Soroban) + nfa_registry (bank keys)
        + global nullifier (each email settles once) ──▶ USDC to the payer stored on the deal
```

**Both-proofs design.** A credit proof alone fails when the seller won't prove. A debit proof alone fails when the money never lands. So:
- the merchant's **credit alert** releases automatically (Teller);
- the payer can prove their **debit alert** to start a default timer if the merchant stalls;
- "not received" is a **bonded dispute** decided by an arbiter, and a late credit proof resolves it instantly.

The contract only knows a **locker** and a **payer**, so buying and selling USDC run on the same engine.
Details: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md), [docs/DECISIONS.md](docs/DECISIONS.md).

**Unique amounts.** The contract adds a random ₦1–₦999 to each deal and allows one open deal per (merchant, amount). A payment is therefore matched even when the bank truncates the narration. The reference is only a secondary check.

**Recipient binding.** Every proof shows who was paid. The signed `To:` must hash, with a salt only the recipient knows, to the deal's recipient (T30). A debit must show the recipient's account digits (T31).

**Teller stays rule-based for money.** The LLM in its Telegram chat has no signer and only talks (T21). The scoped teller key can heartbeat and flag, never move funds (T32).

## Run it yourself

```sh
docker compose up          # web :3000, API :8787 with its own testnet desk, Postgres. No secrets needed.
docker compose --profile teller up   # plus your own Teller (fill .env.teller from apps/teller/.env.example)
```

Tested from a fresh clone: build, zero-secret boot (it generates its own testnet keys), then the buy,
match-fund and TestBank Playwright specs against the local stack all pass.

```sh
pnpm install
pnpm -r test                                    # 112 TypeScript tests (+4 IMAP tests against a real mail server in CI; the SDK's native-proof test needs bb on PATH)
cd contracts && cargo test --workspace          # 91 contract tests, incl. real-proof tests and property tests
cd circuits && nargo test --workspace           # 37 circuit tests
E2E_BASE_URL=https://no-fake-alert.vercel.app pnpm --filter @nofakealert/web exec playwright test --project=desktop
                                                # 20 browser tests on real testnet (passkeys included)
```

Toolchain (pinned, see [docs/VERSIONS.md](docs/VERSIONS.md)):
- Rust stable with `wasm32v1-none`, stellar-cli 30.0.1, Node ≥ 22, pnpm 10;
- `scripts/install-noir-toolchain.sh` installs nargo 1.0.0-beta.9 and bb 0.87.0 (SHA-256 checked).

| Run | Command |
|---|---|
| Scripted testnet flows | `pnpm --filter @nofakealert/scripts e2e:testnet` (buy), `pnpm --filter @nofakealert/api e2e:sell` (sell) |
| Check whether your bank can be supported | `pnpm --filter @nofakealert/template-kit nfa template test alert.eml --dns`. Runs locally; see [docs/ADD_A_BANK.md](docs/ADD_A_BANK.md) |
| Your own Teller | [apps/teller](apps/teller) (folder or IMAP inbox, Telegram optional). It needs only the scoped teller key |
| Deploy the contracts | `scripts/deploy-testnet.sh` (uses the `nfa-deployer` identity by alias) |

## Contracts and evidence (Stellar testnet)

| Contract | Id |
|---|---|
| nfa_escrow | [`CBRCERVBEHC4V4CFGBJYVFMH2Q6TZBVWWKOR24T4AEMFADGEREH5OQPW`](https://stellar.expert/explorer/testnet/contract/CBRCERVBEHC4V4CFGBJYVFMH2Q6TZBVWWKOR24T4AEMFADGEREH5OQPW) |
| nfa_verifier | [`CCFQVQL6U3DLBD5U6TVIJQ3T4GOUVQB4UM57BGSETTSMLWIM4C3HYU2E`](https://stellar.expert/explorer/testnet/contract/CCFQVQL6U3DLBD5U6TVIJQ3T4GOUVQB4UM57BGSETTSMLWIM4C3HYU2E) |
| nfa_registry | [`CDLIJBI3NTT3WIT54ZUHAWQSZ5OIN2RDHPR4MWGBD4WKDF3J4TS3H6Y6`](https://stellar.expert/explorer/testnet/contract/CDLIJBI3NTT3WIT54ZUHAWQSZ5OIN2RDHPR4MWGBD4WKDF3J4TS3H6Y6) |
| nfa_arbitration | [`CC47L66BQTYDMFKE66PLWHRPYMRRQ3DAQLYAB3UG6R6LPP37MWBTPPIG`](https://stellar.expert/explorer/testnet/contract/CC47L66BQTYDMFKE66PLWHRPYMRRQ3DAQLYAB3UG6R6LPP37MWBTPPIG) |
| nfa_match_fund (second app) | [`CB5OAAB6BSWUC67FHK4W6LP7V6HPMNRZAMUJWNVQRJDWJIDQT55SGBJA`](https://stellar.expert/explorer/testnet/contract/CB5OAAB6BSWUC67FHK4W6LP7V6HPMNRZAMUJWNVQRJDWJIDQT55SGBJA) |

| Flow (v3 contracts, zero-knowledge proofs, 2026-12-17) | Transaction |
|---|---|
| Buy: hosted Teller releases on a zero-knowledge credit proof | [`21c5651d…dbbe`](https://stellar.expert/explorer/testnet/tx/21c5651dfa05d6682a6e7c11e664a2f1025bdb9cd4779622c846f05f6f91dbbe) |
| Payer protection: the buyer's debit proof (`claim_paid`) | [`765ed298…a4c2`](https://stellar.expert/explorer/testnet/tx/765ed29887e2d24a3877247f9368d8210baad7d04757054a5347407c27e2a4c2) |
| Sell: the desk's debit proof (`claim_paid`) | [`6bb06c88…191a`](https://stellar.expert/explorer/testnet/tx/6bb06c881bc5ee10eb331f149804a930e5ab7e05f0af48f457b17f8e6843191a) |
| Sell: the seller's own credit proof releases | [`220f2b33…570c`](https://stellar.expert/explorer/testnet/tx/220f2b33b9d92698a105bd23fb89a82a1d7466ba5b741a68954198936a8b570c) |
| A new passkey merchant releases by proving in their browser | [`587121f9…d6ca`](https://stellar.expert/explorer/testnet/tx/587121f9f11244e887af1578b0f42ee768c1a2d78a7be4ce55acbe0331b5d6ca) |
| Dispute ruled by the arbiter (session-ID check) | [`6943c41e…e7c9`](https://stellar.expert/explorer/testnet/tx/6943c41ef956faded068c82838236322c46e021423adc5a8dc5bea68e8b6e7c9) |
| Late credit closes a dispute (no arbiter fee) | [`3dc18c55…4d5b`](https://stellar.expert/explorer/testnet/tx/3dc18c55695271998f57d3bf1dbf72c50890b62b8eb5224875811b926c884d5b) |
| Second app: match fund settles on a proof | [`d1cb5b07…872d`](https://stellar.expert/explorer/testnet/tx/d1cb5b070c0a289200590a2c49b2c960a6ed031417830dcec9282556b5e6872d) |
| History: First TestBank proof verified on-chain (Gate 1, non-hiding v1 verifier) | [`91fce226…2500`](https://stellar.expert/explorer/testnet/tx/91fce226a713ac61bda6a5ab0ba913cbf909830f0c259c43ed370a2522332500) |
| History: Default release after the Classic window (escrow v2) | [`5862b02e…4e43`](https://stellar.expert/explorer/testnet/tx/5862b02e3542f92cf60919daa8916aebf2c13f8653651216f7207c3db81a4e43) |
| **Real-bank proof** | **not yet:** waits on the owner's Gate 0 check of a real GTBank/Opay alert |

More in [docs/EVIDENCE.md](docs/EVIDENCE.md).

## Threat model

37 attacks, each with the tests that defend it, are listed in [docs/THREAT_MODEL.md](docs/THREAT_MODEL.md).
- **36 are tested:** removing the defence fails a named test.
- **T20:** proving is local and the proofs are zero-knowledge (`UltraKeccakZKFlavor`, D-028), so the chain learns only the public outputs. The upstream ZK verifier code is unaudited (below).
- **T13's multisig admin** is a mainnet item.

Highlights:

| # | Attack | Defence |
|---|---|---|
| T1/T3 | Screenshot, or a real alert with one digit edited | Only DKIM-signed proofs move money; edits break the signature (blocked live in the e2e) |
| T7 | Same email used twice | Global nullifier in `nfa_verifier`, shared by every consumer contract |
| T19 | Payment from a stolen account | Sender name vs the payer's KYC-verified name; a mismatch holds the trade |
| T21 | Prompt injection against Teller | The release path has no LLM; email text is never an instruction |
| T27 | Alert signed by amazonses/sendgrid | Only a bank-owned `d=` is accepted, in the registry, the circuit and the prover |
| T30 | Self-transfer between the buyer's own accounts | The proof binds the recipient's salted inbox hash |
| T32 | Teller key stolen | It can only heartbeat and flag |

Security review: [docs/SECURITY_REVIEW.md](docs/SECURITY_REVIEW.md) covers:
- Scout static analysis, with every finding triaged and the real ones fixed;
- cargo/pnpm audit;
- a 2,000-case property run.

## Benchmarks (measured, [docs/BENCHMARKS.md](docs/BENCHMARKS.md))

| | |
|---|---|
| Proof system | Zero-knowledge UltraHonk (`UltraKeccakZKFlavor`, bb 6.1.0); 9,536-byte proofs |
| Circuit | 204,043 UltraHonk gates (header-only, RSA-2048) |
| Native proof (Teller, `bb` 6.1) | 1.4–2.2 s on an M-series Mac; 2.9–4.9 s on the Railway container |
| Browser proof (bb.js 6.1, 8 threads, Chromium) | 15.1 s for the first proof (downloads included), 6.0 s after |
| On-chain `release_with_proof` | 82.3M CPU instructions (20.6% of the 400M tx limit); 0.18–0.47 XLM fee |
| Alert → USDC released (hosted desk) | 9–12 s |

## Bank support

| Bank | Status |
|---|---|
| TestBank (fictional) | Supported on testnet: RSA-2048, header-only, `ToAddress` binding, credit and debit |
| GTBank, Opay, Kuda, Moniepoint, Access, Zenith, UBA, First Bank, PalmPay | Not verified yet: each needs a real alert's DKIM header checked (bank-owned `d=`, `h=` covering from/to/subject/date, no `l=`) |

Anyone can check their own bank locally with `nfa template test` ([docs/ADD_A_BANK.md](docs/ADD_A_BANK.md)). See [docs/BANKS.md](docs/BANKS.md).

## What's real, what's mocked, what's not done

**Real:**
- the five contracts on testnet;
- zero-knowledge Noir proofs of DKIM-signed emails verified on Soroban;
- Circle testnet USDC;
- passkey smart accounts with sponsored fees;
- in-browser and native proving;
- buy and sell, payer protection, bonded disputes and arbiter rulings;
- Teller's rule-based pipeline (folder and IMAP sources);
- the hosted desk and API;
- the match fund;
- the SDK, MCP server and checkout widget;
- the CBN indicative rate;
- merchant onboarding: ads unlock only after one alert is proven end to end in the browser (D-027);
- the PDF proof receipt, the installable PWA with per-deal push, and English/Pidgin UI;
- 20 browser tests that drive all of this on testnet against the production deployment.

**Mocked or demo-only:**
- **TestBank** is fictional. Its signing key is a public test key (D-006): anyone can sign TestBank alerts, and that's the point of a test bank.
- **KYC is a labelled MOCK** (`KYC_PROVIDER=mock`): a typed name, stored once. The Didit path (`KYC_PROVIDER=didit`) refuses until a Didit key is configured.
- **The demo desk** holds its merchant and Teller keys on the server, because it's a hosted demo of a fictional bank account. A real merchant runs Teller on their own machine with only the scoped teller key.
- **The faucet** buys testnet USDC on the testnet DEX (D-011).
- **The demo arbiter** is a key the API holds; a real deployment recruits independent arbiters.

**Limits:**
- The registry is trusted but transparent: timelocked additions, events, immediate revoke. Its admin is a single testnet key; multisig is a mainnet item ([docs/MAINNET.md](docs/MAINNET.md)).
- Auto-release needs email alerts.
- Bank templates need upkeep when banks change their emails.
- Disputes involve a human arbiter.
- The verifier's zero-knowledge code (`rs-soroban-ultrahonk` `develop` @ `1b40928`) is newer than its OpenZeppelin audit and is **unaudited**. Each circuit records its proof system, so a fix or a different system is a timelocked re-registration (D-028).
- Testnet only.

**Not done yet:**
- **A real-bank template and proof.** Waits on the owner's Gate 0 check.
- **Telegram live run.** The chat is unit-tested; the live bot needs the owner's bot token, and its Claude replies need an Anthropic key.
- **Three Scout fixes not yet live.** They are in source but not on testnet until the next contract release ([SECURITY_REVIEW](docs/SECURITY_REVIEW.md)).
- **Remaining features:** EURC/USDT0, staking tiers, CCTP deposits, WhatsApp, and the Registry verified-source badge.
- **Pidgin strings** are written but await review by a native speaker (the owner).

Progress is tracked in [PROGRESS.md](PROGRESS.md).

## For developers

| Tool | What it gives you |
|---|---|
| **Rust** | `nfa-interface` provides `verify_naira_payment(env, verifier, registry, circuit, proof, inputs, expected)`. Example: [contracts/nfa-interface/README.md](contracts/nfa-interface/README.md). `nfa-match-fund` is a complete second contract built on it |
| **TypeScript** | [`@nofakealert/sdk`](packages/sdk): `openDeal`, `watchDeal`, `releaseWithProof`, `claimPaid`, `flag`, `getDeal`, and `proveAlert` (Node), plus generated clients and `humanError()` |
| **Checkout** | [`@nofakealert/checkout`](packages/checkout), "Pay with Naira": a React component any dApp can embed |
| **MCP** | [`apps/mcp`](apps/mcp) is a stdio server: read-only by default, write tools only with an explicit testnet key. Includes a Claude Desktop config |
| **Bank template kit** | `nfa template test` (see [docs/ADD_A_BANK.md](docs/ADD_A_BANK.md)) |

Every package has its own README.

## Repository

| Directory | Contents |
|---|---|
| `contracts/` | Soroban: escrow, registry, verifier, arbitration, match fund, interface |
| `circuits/` | Noir: TestBank credit and debit, plus the shared library |
| `packages/` | sdk, prover, bank-templates, checkout, template-kit |
| `apps/` | web, api, teller, testbank, mcp |
| `scripts/` | deploy, e2e, toolchain |
| `docs/` | Documentation |

Built for **Stellar Hacks: Full Orbit** by Gbangbola Oluwagbemiga Philip, founder of SecureFlow (winner, Scaffold Stellar Hackathon 2025) and organiser of a Lagos community meetup. Licence: Apache-2.0.
