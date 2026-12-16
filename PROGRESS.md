# PROGRESS: No Fake Alert

> Honest status only. Nothing is "done" unless it runs and has a test. See CLAUDE.md §11–12.

## Self-check score (interim, 2026-12-16; final pass before submission)
| Criterion | Score | Evidence / what's missing |
|---|---|---|
| Working product (30) | 7/10 | Fresh clone → `docker compose up` → buy, fund and TestBank specs pass locally. Production passes 10/10 browser tests on testnet (buy, sell, disputes, passkeys). **Missing: the real-bank proof (Gate 0).** |
| Innovation (25) | 8/10 | ZK bank-email proofs verified on Soroban; both-proofs incentive design; Teller auto-release; the proof as a building block (second contract `nfa_match_fund`, checkout widget, SDK, MCP) |
| Market fit (25) | 5/10 | Mobile-first passkey flow, both directions, the CBN indicative rate. Pidgin UI (awaiting the owner's review), PWA with push, merchant onboarding wizard. **Missing: any real bank template, real merchant feedback (owner-led).** |
| Code quality (20) | 8/10 | CI green; 36/37 threat rows tested; property tests (2,000-case run); Scout + audits triaged; a README per package. **Missing: the Registry verified-source badge; three Scout fixes await the next contract release.** |

## Phases
| # | Phase | Status | How to verify | Tests | Gaps |
|---|---|---|---|---|---|
| 0 | Gate 0: bank email check | **blocked on owner** | `docs/research/gate0-bank-check.md`; or run `nfa template test` on a real alert ([docs/ADD_A_BANK.md](docs/ADD_A_BANK.md)) | n/a | Owner must check real GTBank/Opay headers |
| 1 | Repo scaffold | done | `.github/workflows/ci.yml`; `docs/VERSIONS.md` | CI: fmt, clippy, contract, circuit and TS tests; web lint and build; e2e on main | – |
| 2 | Gate 1 spike | done | tx [`91fce226…2500`](https://stellar.expert/explorer/testnet/tx/91fce226a713ac61bda6a5ab0ba913cbf909830f0c259c43ed370a2522332500) (`docs/EVIDENCE.md`) | verifier tests incl. real proof + budget | Real-bank proof waits on Gate 0 |
| 3 | Contracts core | done | `cd contracts && cargo test --workspace` | 90 (escrow 51, arbitration 13, registry 8, verifier 9, match fund 9) | Multisig admin (mainnet, `docs/MAINNET.md`) |
| 4 | Circuits complete | done (TestBank) | `cd circuits && nargo test --workspace`; prover tests run both circuits | 37 circuit + 14 prover tests (credit, debit, T27 selection) | Real bank template (Gate 0) |
| 5 | Provers + benchmarks | done | `docs/BENCHMARKS.md`; `/testbank` proves in the browser | prover 14; e2e T20 | Peak browser memory not measured |
| 6 | Web happy path | done | https://no-fake-alert.vercel.app | 10 Playwright tests on testnet, all passing against production (2026-12-16) | – |
| 7 | Teller agent | done | `apps/teller` (folder + IMAP, heartbeat, auto-flag, anomalies, Telegram) | Teller 31 + 4 IMAP (real mail server) | Telegram not run live (needs owner's bot token); Gmail API source not built (IMAP covers Gmail) |
| 8 | Payer protection + disputes | done | `/deal/[id]` protection panel, `/disputes`, `/arbiter`; e2e dispute specs | 2 dispute browser tests + contract tests (T14–T18, T25, T28, T29, T35, T37) | – |
| 9 | Reputation, explorer, registry, banks, developers | done | `/proofs`, `/proof/[id]`, `/banks` (changelog from events), `/stats`, `/developers` | e2e (receipt) | – |
| 10 | SDK, Rust crate, MCP, AGENTS.md | done | `packages/sdk` (`example:buy` live), `contracts/nfa-interface`, `apps/mcp`, `AGENTS.md` | SDK 11, MCP 7 | – |
| 11 | Hardening | in progress | `docs/SECURITY_REVIEW.md`, `docs/THREAT_MODEL.md` (36/37 tested) | 2,000-case property run; Scout triaged | Registry verified-source badge; next contract release (3 Scout fixes) |
| 12 | One-command run | done | `docker compose up` from a fresh clone (D-020) | buy + fund + TestBank specs pass against the local stack | – |
| 13 | Market evidence | not started | | | Owner-led: 3–5 Lagos merchants, real quotes only |
| 14 | Submission | in progress | README, `docs/ARCHITECTURE.md`, `docs/EVIDENCE.md` | | `docs/DEMO.md`, `docs/SUBMISSION.md`, demo video (owner) |
| 15 | Extended scope (§4.9, §4.10) | in progress | Done: sell direction, KYC name match (mock provider), checkout + match fund, template kit, stats, indicative rate (CBN), SECURITY.md, MAINNET.md, observability, Pidgin, PWA + push, PDF receipt, onboarding wizard (D-027) | see packages; e2e pwa, i18n, receipt, onboarding | EURC/USDT0, staking tiers, CCTP, WhatsApp, Didit live, Registry badge |

## Log
- 2026-12-10: Folder created with CLAUDE.md, docs/PLAN.md and this file. No code (hackathon starts 2026-12-14 17:00 UTC+1).
- 2026-12-10: Owner decision: NFA is FINAL. Lifeboat fallback removed; Gate 1 now escalates within NFA.
- 2026-12-10: Spec review fixes: Teller key can't release; per-deal naira recipient; protection modes (Teller/Classic); escalation guard; dual-domain registry; binding-method templates; contract-chosen unique amount; late-credit bond handling (T34–T37).
- 2026-12-11: Pre-window research (no project code). Toolchain: stellar-cli 25.2.0 → 30.0.1; nargo 1.0.0-beta.9 and bb 0.87.0 installed (SHA-256 checked). Found the Soroban Noir verifier (NethermindEth/rs-soroban-ultrahonk, SDK 30). In a scratch folder: ported zkemail.nr to beta.9 (45/45 lib tests pass), header-only RSA-2048 DKIM = 127,807 gates, 4.5 s native prove, verified in the Soroban verifier test env at ~60M CPU / 2.5 MB. Not yet on testnet. Key risk: verifier proofs are non-ZK (non-hiding). Details in docs/research/2026-12-11-verifier-spike.md.
- 2026-12-14 17:00: Window opened. Repo created (private) and first commit pushed from Gbangbolaoluwagbemiga.
- 2026-12-15: TESTBANK credit circuit (223,576 gates), TS prover and DKIM signer. nfa-verifier deployed to testnet; the real TESTBANK proof verified on-chain (Gate 1 done): tx 91fce226a713ac61bda6a5ab0ba913cbf909830f0c259c43ed370a2522332500.
- 2026-12-15: nfa-registry, nfa-escrow, nfa-arbitration written and tested (75 contract tests, all passing; clippy -D warnings and fmt clean), deployed to testnet (`deployments/testnet.json`). Circuit negative tests for T4/T5/T6 added (37 circuit tests). Threat model mapped to tests (`docs/THREAT_MODEL.md`).
- 2026-12-15 23:12: Testnet E2E passes on the redeployed escrow: ad → liquidity → bond → heartbeat → take_ad (contract-chosen ₦50,190.00) → TESTBANK alert → native proof → `release_with_proof`, buyer +31.25 USDC, 19 s alert-to-release (tx [`21fb234c…cb87`](https://stellar.expert/explorer/testnet/tx/21fb234cde1a2fc02e028ae9553ea132a64268d39969aaf7fc326f69edbecb87)). The first attempt exposed a simulation/execution PRNG mismatch in `take_ad`; fixed by a per-deal reseed (D-014) with a regression test.
- 2026-12-16: SDK (generated clients), Next.js web app (landing, market, deal, TestBank, merchant, proofs, banks, stats, developers), Teller pipeline, API with hosted demo desk, faucet and fee relayer. Deployed: web on Vercel (https://no-fake-alert.vercel.app), API + Postgres on Railway. Browser prover works (13.8 s, 8 threads) and its proofs pass the deployed verifier. Playwright e2e on real testnet: forged alert blocked, browser proof with no email bytes on the wire, full buy flow, passkey buyer and passkey merchant flows: 7/7 passing against production with parallel workers.
- 2026-12-16 (afternoon): Escrow v2 (admin can't swap verifier/registry/arbitration, D-024). KYC name match with a labelled mock provider (T19). Naira Match Fund (second app). Checkout widget. `docker compose up` verified from a fresh clone. Template kit CLI and docs/ADD_A_BANK.md.
- 2026-12-16 (evening): Production browser suite 9/9 on the v2 contracts, incl. both dispute flows. Sell direction built and verified live (e2e:sell, default finalize, browser spec locally and on production). CBN indicative rate. Scout static analysis run (rustc 1.98 for dylint) and triaged; fixes for arbitration admin transfer and match-fund precision (not yet redeployed). Found and fixed transactions built outside the per-account queue (API and Teller). Teller anomaly messages; IMAP source tested against GreenMail in CI. SDK lifecycle helpers + live example (deal 12). A README for every package; ARCHITECTURE.md; threat model 36/37 tested.
- 2026-12-17: PDF proof receipt (pdf-lib) shipped; e2e receipt spec passes on production. Merchant onboarding wizard (D-027): a ₦1.00 TestBank alert or the merchant's own .eml goes through template, To:, DKIM, in-browser proof, verifier simulation, to_hash, last 4 and registry checks before Create ad unlocks. New e2e onboarding spec (wrong inbox, edited alert, non-email) passes locally.
- 2026-12-17: Found while testing onboarding: the PWA service worker (since d8facc2) stalled in-browser proving on controlled pages, production included. Fixed (worker scripts and wasm bypass the cache, D-026). New regression test fails on the old worker and passes on the fix.
