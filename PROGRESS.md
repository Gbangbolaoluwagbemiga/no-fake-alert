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
| 0 | Gate 0: bank email check + verifier research | in progress | Verifier research done: `docs/research/2026-12-11-verifier-spike.md`. Bank check: waiting on owner (`docs/research/gate0-bank-check.md`) | n/a (research, no project code) | Real-bank DKIM details unknown; DoraHacks Resources tab not yet read |
| 1 | Repo scaffold | not started | | | |
| 2 | Gate 1 spike (escalation ladder, no pivot) | not started | | | |
| 3 | Contracts core | not started | | | |
| 4 | Circuits complete | not started | | | |
| 5 | Provers + benchmarks | not started | | | |
| 6 | Web happy path | not started | | | |
| 7 | Teller agent | not started | | | |
| 8 | Payer protection + disputes | not started | | | |
| 9 | Reputation, explorer, registry, banks, developers pages | not started | | | |
| 10 | SDK, Rust crate, MCP, AGENTS.md | not started | | | |
| 11 | Hardening + CI + Registry badge | not started | | | |
| 12 | One-command run | not started | | | |
| 13 | Market evidence | not started | | | |
| 14 | Submission | not started | | | |
| 15 | Extended scope + odds-raising features (§4.9, §4.10) | not started | | | |

## Log
- 2026-12-10: Folder created with CLAUDE.md, docs/PLAN.md and this file. No code (hackathon starts 2026-12-14 17:00 UTC+1).
- 2026-12-10: Owner decision: NFA is FINAL. Lifeboat fallback removed; Gate 1 now escalates within NFA.
- 2026-12-10: Spec review fixes: Teller key can't release; per-deal naira recipient; protection modes (Teller/Classic); escalation guard; dual-domain registry; binding-method templates; contract-chosen unique amount; late-credit bond handling (T34–T37).
- 2026-12-11: Pre-window research (no project code). Toolchain: stellar-cli 25.2.0 → 30.0.1; nargo 1.0.0-beta.9 and bb 0.87.0 installed (SHA-256 checked). Found the Soroban Noir verifier (NethermindEth/rs-soroban-ultrahonk, SDK 30). In a scratch folder: ported zkemail.nr to beta.9 (45/45 lib tests pass), header-only RSA-2048 DKIM = 127,807 gates, 4.5 s native prove, verified in the Soroban verifier test env at ~60M CPU / 2.5 MB. Not yet on testnet. Key risk: verifier proofs are non-ZK (non-hiding). Details in docs/research/2026-12-11-verifier-spike.md.
