# PROGRESS: No Fake Alert

> Honest status only. Nothing is "done" unless it runs and has a test. See CLAUDE.md §11–12.

## Self-check score (fill in before submission)
| Criterion | Score | Evidence |
|---|---|---|
| Working product (30) | – | |
| Innovation (25) | – | |
| Market fit (25) | – | |
| Code quality (20) | – | |

## Phases
| # | Phase | Status | How to verify | Tests | Gaps |
|---|---|---|---|---|---|
| 0 | Gate 0: bank email check + verifier research | in progress | Verifier research: `docs/research/2026-12-11-verifier-spike.md`. Bank check: waiting on owner (`docs/research/gate0-bank-check.md`) | n/a | Real-bank DKIM details unknown; DoraHacks Resources tab not yet read |
| 1 | Repo scaffold | done | `git config user.name`; `.github/workflows/ci.yml`; `docs/VERSIONS.md` | CI runs fmt, clippy, contract/circuit/TS tests | – (CI green on GitHub since `d6fa425`) |
| 2 | Gate 1 spike | **done** | TESTBANK alert proof verified on testnet: tx `91fce226…2500` (`docs/EVIDENCE.md`) | `nfa-verifier` 8 tests incl. real proof + budget | Real-bank proof waits on Gate 0 |
| 3 | Contracts core | **done** | `cd contracts && cargo test --workspace`; `pnpm --filter @nofakealert/scripts e2e:testnet` (full buy flow on testnet, `docs/EVIDENCE.md`) | 76 contract tests (escrow 49 incl. property test, verifier 8, registry 7, arbitration 12) | Multisig admin (single deployer key on testnet; `docs/MAINNET.md` pending) |
| 4 | Circuits complete | in progress | `cd circuits && nargo test --workspace` | 37 circuit lib tests incl. T4/T5/T6/T30 negatives | Debit circuit; real bank template (Gate 0) |
| 5 | Provers + benchmarks | **done** | `/testbank` proves in the browser (bb.js worker); Teller proves natively; `docs/BENCHMARKS.md` | prover 6, e2e `T20` | Peak browser memory not measured |
| 6 | Web happy path | **done** | https://no-fake-alert.vercel.app; `pnpm --filter @nofakealert/web e2e` (passkey wallet → take ad → TestBank → release) | 7 Playwright tests on testnet (all passing against production, 3 parallel workers) | Pidgin, PWA not started |
| 7 | Teller agent | in progress | `apps/teller` (folder watcher, heartbeat, /healthz); the hosted desk runs it on Railway | Teller 7 (incl. T3, T8, T21, T30) | IMAP/Gmail sources, Telegram bot, auto-flag loop |
| 8 | Payer protection + disputes | in progress (contracts only) | escrow + arbitration tests (T14–T18, T25, T28, T29, T35, T37) | see phase 3 | Debit circuit, Teller auto-flag, dispute UI |
| 9 | Reputation, explorer, registry, banks, developers pages | **done** | `/proofs`, `/proof/[id]`, `/banks`, `/stats`, `/developers` | covered by e2e (receipt) | Registry changelog from events |
| 10 | SDK, Rust crate, MCP, AGENTS.md | in progress | `packages/sdk` (generated clients), `contracts/nfa-interface` README | SDK 6 | MCP server, AGENTS.md, demo consumer app |
| 11 | Hardening + CI + Registry badge | in progress | CI green on every push (fmt, clippy, contract/circuit/TS tests, wasm hashes, web circuit check); `docs/THREAT_MODEL.md` 31/37 fully tested | see above | Static analysis, higher-count fuzzing, Registry publish, e2e in CI |
| 12 | One-command run | not started | | | |
| 13 | Market evidence | not started | | | Owner-led |
| 14 | Submission | not started | | | |
| 15 | Extended scope + odds-raising features (§4.9, §4.10) | not started | | | |

## Log
- 2026-12-10: Folder created with CLAUDE.md, docs/PLAN.md and this file. No code (hackathon starts 2026-12-14 17:00 UTC+1).
- 2026-12-10: Owner decision: NFA is FINAL. Lifeboat fallback removed; Gate 1 now escalates within NFA.
- 2026-12-10: Spec review fixes: Teller key can't release; per-deal naira recipient; protection modes (Teller/Classic); escalation guard; dual-domain registry; binding-method templates; contract-chosen unique amount; late-credit bond handling (T34–T37).
- 2026-12-11: Pre-window research (no project code). Toolchain: stellar-cli 25.2.0 → 30.0.1; nargo 1.0.0-beta.9 and bb 0.87.0 installed (SHA-256 checked). Found the Soroban Noir verifier (NethermindEth/rs-soroban-ultrahonk, SDK 30). In a scratch folder: ported zkemail.nr to beta.9 (45/45 lib tests pass), header-only RSA-2048 DKIM = 127,807 gates, 4.5 s native prove, verified in the Soroban verifier test env at ~60M CPU / 2.5 MB. Not yet on testnet. Key risk: verifier proofs are non-ZK (non-hiding). Details in docs/research/2026-12-11-verifier-spike.md.
- 2026-12-14 17:00: Window opened. Repo created (private) and first commit pushed from Gbangbolaoluwagbemiga.
- 2026-12-15: TESTBANK credit circuit (223,576 gates), TS prover and DKIM signer. nfa-verifier deployed to testnet; the real TESTBANK proof verified on-chain (Gate 1 done): tx 91fce226a713ac61bda6a5ab0ba913cbf909830f0c259c43ed370a2522332500.
- 2026-12-15: nfa-registry, nfa-escrow, nfa-arbitration written and tested (75 contract tests, all passing; clippy -D warnings and fmt clean), deployed to testnet (`deployments/testnet.json`). Circuit negative tests for T4/T5/T6 added (37 circuit tests). Threat model mapped to tests (`docs/THREAT_MODEL.md`).
- 2026-12-15 23:12: Testnet E2E passes on the redeployed escrow: ad → liquidity → bond → heartbeat → take_ad (contract-chosen ₦50,190.00) → TESTBANK alert → native proof → `release_with_proof`, buyer +31.25 USDC, 19 s alert-to-release (tx `21fb234c…cb87`). The first attempt exposed a simulation/execution PRNG mismatch in `take_ad`; fixed by a per-deal reseed (D-014) with a regression test.
- 2026-12-16: SDK (generated clients), Next.js web app (landing, market, deal, TestBank, merchant, proofs, banks, stats, developers), Teller pipeline, API with hosted demo desk, faucet and fee relayer. Deployed: web on Vercel (https://no-fake-alert.vercel.app), API + Postgres on Railway. Browser prover works (13.8 s, 8 threads) and its proofs pass the deployed verifier. Playwright e2e on real testnet: forged alert blocked, browser proof with no email bytes on the wire, full buy flow, passkey buyer and passkey merchant flows: 7/7 passing against production with parallel workers.
