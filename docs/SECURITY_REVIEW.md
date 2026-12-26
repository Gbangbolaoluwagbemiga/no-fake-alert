# Security review

This review is a self-assessment made during the hackathon. It is **not** an audit by a
third party. Every result below was produced by the command shown, on 2026-12-16, against
the code at the commit that adds this file.

## 1. Static analysis: Scout (CoinFabrik) for Soroban

Tool: `cargo-scout-audit` 0.3.19 (CoinFabrik), built with rustc 1.98.0 (dylint needs ≥ 1.98; the
project itself builds with stable). Run from each contract directory: `cargo +1.98.0 scout-audit`.

| Contract | Critical | Medium | Minor | Enhancement |
|---|---|---|---|---|
| nfa-escrow | 31 | 4 | 0 | 19 |
| nfa-arbitration | 3 | 5 | 0 | 10 |
| nfa-registry | 2 | 6 | 0 | 4 |
| nfa-verifier | 2 | 2 | 0 | 6 |
| nfa-match-fund | 10 | 4 | 0 | 5 |

**Triage, by detector:**

| Detector | Count | Verdict | Why |
|---|---|---|---|
| `overflow-check` "addition could overflow / subtraction could underflow" (all the Criticals) | 48 | **Accepted, not exploitable** | The workspace release profile sets `overflow-checks = true` ([contracts/Cargo.toml](../contracts/Cargo.toml)), so any overflow panics and the whole transaction reverts; nothing can wrap. The values are bounded anyway: amounts ≤ `max_deal`, timestamps far below `u64::MAX`, counters incremented by 1. The property tests (§3) exercise these paths. |
| `missing_new_admin_auth` | 2 (registry, verifier) | **False positive** | Both call `require_admin()` (current admin's `require_auth`) **and** `new_admin.require_auth()`. Scout misses the helper. Now covered by `admin_transfer_needs_both_the_old_and_new_admin_to_sign` in each contract. |
| *(not flagged)* arbitration `transfer_admin` | 1 | **Fixed in source** | While checking the finding above, arbitration's `transfer_admin` turned out to require only the current admin. A typo would hand the arbiter set to an address nobody controls. It now requires both; the test fails without the fix (mutation-checked). |
| `avoid_vec_map_input` on `public_inputs` | 4 | **False positive** | `nfa_verifier::verify` rejects a wrong count (`WrongPublicInputCount`) and out-of-range values (`PublicInputOutOfRange`) before any use. |
| `divide_before_multiply` in `match_for` | 1 | **Fixed in source** | Now multiplies first and rounds once; `match_for_rounds_once_not_twice` shows the old order losing a stroop. |
| `unsafe_unwrap` (match fund `settle`) | 2 | **Fixed in source** | Typed `NotConfigured` (#12) instead of a panic. |
| `storage_change_events` / "Vec op without access control" / dynamic storage / unbounded loop | 31 | **Reviewed, accepted** | The flagged lists are admin-only and timelocked (bank keys, arbiters, circuits), per-deal (at most 2 nullifiers), or the open-disputes list, which grows only with bonded disputes. Every state change that matters to users emits an event (the API indexer and the registry changelog read them). |

**Live on testnet since 2026-12-17:** the three "fixed in source" items shipped in release v3
(D-028), with arbitration `CC47L66B…TPPIG` and match fund `CB5OAAB6…SGBJA`, together with the
zero-knowledge verifier and escrow v3 (see docs/EVIDENCE.md). The retired arbitration v2 still
needs only one admin signature, but escrow v3 doesn't call it and its admin (`nfa-deployer`) has
never called `transfer_admin`. Release v4 (v0.4.2, D-029) was built from the same source plus staking tiers, so the fixes carry forward to arbitration `CAZJPYNK…VAS2` and match fund `CB7TTIXH…IAHK`.

## 2. Dependency advisories

**Rust (`cd contracts && cargo audit`)** reports 2 vulnerabilities and 2 "unmaintained" warnings:

| Advisory | Crate | Reaches the deployed contracts? |
|---|---|---|
| RUSTSEC-2026-0387 (timing variability) | crypto-bigint 0.5.5 | **No** |
| RUSTSEC-2026-0620 (AVX-512 scalar mult) | curve25519-dalek 4.1.3 | **No** |
| RUSTSEC-2026-0543 (unmaintained) | chrono 0.4.46 | No |
| RUSTSEC-2024-0436 (unmaintained) | paste 1.0.15 | No (a proc-macro) |

All of them arrive through `soroban-env-host`, the local test host that `soroban-sdk` pulls in
for native builds only. The deployed wasm is built for `wasm32v1-none`, and there they are
absent:

```sh
cargo tree -p nfa-escrow -p nfa-verifier -p nfa-registry -p nfa-arbitration -p nfa-match-fund \
  --target wasm32v1-none -e normal -i crypto-bigint            # warning: nothing to print
cargo tree ... --target wasm32v1-none -e normal -i curve25519-dalek@4.1.3   # nothing to print
cargo tree --target wasm32v1-none -e normal -p nfa-escrow | grep -c soroban-env-host   # 0
```

They affect only test runs on the developer's machine. The fix is a `soroban-sdk` release
that bumps them.

**TypeScript (`pnpm audit --prod`):** no known vulnerabilities.

## 3. Property testing and fuzzing

`contracts/nfa-escrow/src/test.rs` (`props`) drives random sequences of every escrow entry
point and checks these invariants after each step:
- funds are conserved (escrow balance = liquidity + locked + bonds);
- no double release;
- no release after a refund;
- no nullifier reused;
- only valid state transitions happen.

| Run | Cases | Result |
|---|---|---|
| CI default | 96 | passes on every push |
| Deep run: `NFA_FUZZ_CASES=2000 cargo test --release -p nfa-escrow props` | 2,000 | passed in 298 s |

## 4. Findings fixed during the build

| # | Finding | Severity | Fix | Test |
|---|---|---|---|---|
| F1 | `set_config` let the escrow admin swap the verifier, registry or arbitration contract, which was a path to drain every open deal | **High** | Those addresses are now locked; windows have minimums and bonds and fees have maximums. Windows have **no maximum**: the escrow admin (2-of-3 multisig, no timelock on `set_config`) could set very long ones, and open deals read the current settings, so unproven claims could stall. It can't redirect funds, and a credit proof or the locker's own release still settles a deal. Add maximums in the next escrow release. Escrow v2 was redeployed (D-024) | `admin_cannot_swap_the_verifier_registry_or_arbitration`, `config_bounds_keep_windows_and_bonds_sane` |
| F2 | A consumer contract that wasn't allowlisted got a misleading `AlreadyUsed` instead of a clear refusal | Low | `NotAConsumer` (#11) in the match fund | match-fund tests |
| F3 | Concurrent submissions from one account (faucet, top-ups, rulings) collided on sequence numbers | Medium (availability) | A per-account queue (D-022) | `serial.test.ts` |
| F4 | The queue still assembled transactions *before* entering it, so a stale sequence number could fail the second of two calls. Seen live: the sell ad's shutdown pause failed silently. Teller had the same pattern for heartbeat vs release | Medium (availability of the release path) | `submit()` (API) and `oneAtATime()` (Teller) build inside the queue and rebuild on retry | `serial.test.ts` "submit", `apps/teller/test/send.test.ts`. Live: both ads now pause on SIGTERM |
| F5 | A fresh clone was missing TestBank's public key in the web app (`*.pem` gitignored), so every alert showed as FORGED | Medium (correctness) | Key committed with a gitignore exception; CI diffs it against the fixture | CI `circuits` job |
| F6 | The shutdown handler was registered after slow startup work, so an early SIGTERM left the ad live with no Teller behind it | Low | Registered right after the desk starts | Live: ad paused on SIGTERM |

## 5. Design-level protections (see THREAT_MODEL.md for the full table)

- **No admin path to user funds:**
  - The escrow admin can't change the verifier or registry (F1).
  - Registry and verifier changes are timelocked, with immediate revoke (T12, T13).
- **Teller's key is scoped** (T32). It can only heartbeat and flag. The LLM in the chat has no signer (T21).
- **The relayer sponsors an allowlist only:**
  - escrow, arbitration, and the match fund's `pledge`/`settle`;
  - fees are capped and rate-limited per IP, account and deal (T22).
- **Proofs bind the recipient** (T30, T31). Nullifiers are global across consumer contracts (T7).

## 6. Known limits

- **Not externally audited.** Mainnet needs an audit (docs/MAINNET.md).
- **The zero-knowledge verifier code is unaudited.** Proofs are zero-knowledge UltraHonk since release v3 (D-028), verified by `rs-soroban-ultrahonk` `develop` @ `1b40928`. Its ZK flavour (PRs #118–#121) landed after the OpenZeppelin audit of `661db07`. Each circuit records its proof system, so a flaw in the ZK path can be answered by revoking the circuit at once and registering a fixed or different one through the timelock.
- **Admin keys on testnet.** Since release v4 every admin is a 2-of-3 multisig account (D-029); on testnet one person holds the three signer keys. On mainnet they must be different people (MAINNET.md).
