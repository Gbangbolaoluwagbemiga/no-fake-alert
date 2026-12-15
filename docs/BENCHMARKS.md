# Benchmarks

All numbers are measured, never estimated. Re-run the commands to reproduce them.
Machine for native timings: the owner's Mac (Apple Silicon), bb 0.87.0, nargo 1.0.0-beta.9.

## Circuit size

| Circuit | Gates (UltraHonk) | Notes | Command |
|---|---|---|---|
| `testbank_credit` | 223,576 (< 2^18) | header-only, RSA-2048, ToAddress binding, 1,024-byte header | `bb gates --scheme ultra_honk -b circuits/target/testbank_credit.json` |

## Proving (native, Teller's path)

| Step | Time | Command |
|---|---|---|
| Witness (noir_js) | 1.2 s | `pnpm --filter @nofakealert/scripts prove-fixture` |
| Proof (`bb prove`, UltraKeccak, non-ZK) | 2.3 s | same |
| Proof size | 14,592 bytes | |
| Verification key | 1,760 bytes | |

Browser proving (bb.js in a Web Worker): **not measured yet** (phase 5).

## On-chain verification (Soroban)

Test environment (`soroban-sdk` 30 test host, same metering as the network):

| Call | CPU instructions | Memory | % of tx limit (400M CPU / 40 MiB) | Test |
|---|---|---|---|---|
| `nfa_verifier.verify` (UltraHonk + decode 14 outputs) | 61,975,758 | 2,627,377 B | 15.5% / 6.3% | `cargo test -p nfa-verifier budget -- --nocapture` |
| `nfa_escrow.release_with_proof` (verify + registry + nullifier + USDC transfer) | 62,841,876 | 3,012,231 B | 15.7% / 7.2% | `cargo test -p nfa-escrow real_testbank -- --nocapture` |

## On testnet (real transactions)

| Transaction | Fee charged | Tx |
|---|---|---|
| `release_with_proof` (real UltraHonk proof, 14 public outputs, USDC transfer) | 3,565,161 stroops (0.357 XLM) | `21fb234cde1a2fc02e028ae9553ea132a64268d39969aaf7fc326f69edbecb87` |
| `take_ad` (creates the deal and its persistent entries, so most of the fee is rent) | 8,378,683 stroops (0.838 XLM) | `001da315d09bdbc80136cf3a2a597c012472834d7b1a0357402916b54b2b0ac5` |

Alert to release in the scripted E2E: **19 s**, including witness generation (1.4 s), native proving (2.3 s) and two RPC round trips (`pnpm --filter @nofakealert/scripts e2e:testnet`).

## Contract sizes (release wasm, `stellar contract build`)

| Contract | Bytes |
|---|---|
| nfa_escrow | 40,829 |
| nfa_verifier | 33,406 |
| nfa_arbitration | 13,910 |
| nfa_registry | 10,432 |
