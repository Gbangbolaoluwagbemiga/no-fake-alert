# Benchmarks

All numbers are measured, never estimated. Re-run the commands to reproduce them.
Machine for native timings: the owner's Mac (Apple Silicon), bb 6.1.0, nargo 1.0.0.

Since 2026-12-17 every proof is **zero-knowledge UltraHonk** (`UltraKeccakZKFlavor`, `bb -t evm`; D-028).
The "non-ZK" column is the previous toolchain (bb 0.87.0, nargo 1.0.0-beta.9, D-001), kept for comparison.

## Circuit size

| Circuit | Gates (UltraHonk) | Non-ZK (old libs) | Notes | Command |
|---|---|---|---|---|
| `testbank_credit` | 204,043 (< 2^18) | 223,576 | header-only, RSA-2048, ToAddress binding, 1,024-byte header | `bb gates -t evm -b circuits/target/testbank_credit.json` |
| `gtbank_credit` | 799,537 (< 2^20) | – | **body proof**: RSA-1024 over a 1,536-byte header, plus SHA-256 of up to 4,096 bytes of body tail from an off-circuit midstate, two fixed template literals (569 bytes with one movable line break, and 87 bytes) and the amount cell | `bb gates -t evm -b circuits/target/gtbank_credit.json` |
| `opay_debit` | 1,044,240 (< 2^20) | – | **body proof**: RSA-2048 over a 1,536-byte header, plus SHA-256 of up to 8,192 bytes of body tail, a fixed 1,472-byte chain of Opay rows with four typed holes, and the recipient's Name row | `bb gates -t evm -b circuits/target/opay_debit.json` |
| `zenith_credit` (beta) | 953,019 (< 2^20) | – | **body proof**: RSA-2048 over a 1,536-byte header, SHA-256 of up to 7,168 bytes of body tail, the whole Subject, and a 532-byte chain of bank text from the holder's name to the account | `bb gates -t evm -b circuits/target/zenith_credit.json` |
| `access_credit_*` (beta) | 261,340 with a 1024-bit key, 273,220 with a 2048-bit one (< 2^19) | – | header-only, ToAddress binding, 1,536-byte header, the whole Subject checked | `bb gates -t evm -b circuits/target/access_credit_2048.json` |

## Proving

| Prover | ZK (now) | Non-ZK | Where / command |
|---|---|---|---|
| Witness (noir_js) | 0.8–1.0 s | 1.2 s | `pnpm --filter @nofakealert/scripts exec tsx prove-fixture.ts` |
| Native `bb prove` (Teller's path) | 1.4 s (prove only); 2.2 s with `--write_vk` as Teller runs it | 2.3 s | same; peak RSS 430 MB (`/usr/bin/time -l`, D-028) |
| bb.js 6.1 (WebAssembly) in Node, 8 threads | 2.4 s | 8.4 s | `proveWasm` (fallback path for Teller) |
| bb.js 6.1 in a browser Web Worker, 8 threads, cross-origin isolated | **15.1 s** first proof (includes downloading the circuit, wasm and proving parameters); **6.0 s** the next | 13.8 s (first) | headless Chromium on the owner's Mac against https://no-fake-alert.vercel.app/testbank, click "Generate proof" to "Public outputs" |
| Native `bb prove`, `gtbank_credit` (a real GTBank alert, 2026-12-22) | 7.2 s; witness ~3 s; peak RSS 1.4 GB. The first run on a machine took 102 s, downloading the larger proving parameters | – | `scripts/prove-alert.ts --template gtbank_credit` |
| Native `bb prove`, `opay_debit` (a real Opay debit alert, 2026-12-24) | 9.4 s; witness 2.5 s (the LayoutPay fixture: 7.6–7.9 s) | – | `scripts/prove-alert.ts --template opay_debit` |
| Native `bb prove`, `zenith_credit` (a real Zenith alert, 2026-12-27) | 7.2 s; witness 2.4 s | – | `scripts/prove-alert.ts --template zenith_credit` |
| bb.js 6.1 in a browser Web Worker, `zenith_credit` (the same alert) | **19.8 s**, circuit and proving parameters loaded from localhost | – | headless Chromium on the same Mac, a local production build of /verify. One run |
| Native `bb prove`, the first four beta circuits (two are now retired; fictional alerts, 2026-12-27) | 1.9–2.1 s with `--write_vk`; proofs of 9,536 bytes (1024-bit key) and 9,920 bytes (2048-bit) | – | `pnpm --filter @nofakealert/scripts beta-banks` |
| bb.js 6.1 in a browser Web Worker, `gtbank_credit` (the real ₦639 GTBank alert, 2026-12-22) | **17.5 s** from "Make the proof" to "Proof ready" (proving 14.1 s, 8 threads); needs 2^20 proving-parameter points (a 32 MiB download, cached after the first proof) | – | headless Chromium (Apple M1 Pro, 8 cores) on a local `next dev` build of /verify, loading the alert under "Use my email". A phone will be slower and needs more free memory than for TestBank |
| bb.js 6.1 in a browser Web Worker, `opay_debit` (the real ₦1,025 Opay alert, 2026-12-26) | **20.1 s** from "Make the proof" to "Publish the receipt", first proof, circuit and proving parameters loaded from localhost | – | headless Chromium on the same Mac, a local production build of /verify. One run |
| Proof size | 9,536 bytes (`gtbank_credit`: 10,304) | 14,592 bytes | |
| Verification key | 1,888 bytes | 1,760 bytes | |

Peak browser memory while proving (2026-12-17, `node apps/web/scripts/bench-memory.mjs`): headless
Chromium against https://no-fake-alert.vercel.app/testbank, sampling the resident memory (RSS) of the
whole browser process tree every 100 ms through a full "Generate proof". Three runs:

| | Idle (page loaded) | Peak while proving |
|---|---|---|
| Renderer process (the tab and its Web Worker) | 196 MB | 658–689 MB |
| Whole browser (all processes) | ~500 MB | 931–958 MB |

Proving took 14–19 s in these runs (cold cache each time). So a phone needs roughly 0.7 GB free for
the tab; that is why Teller (native `bb`, 430 MB peak) is the default prover for merchants, and the
buyer's debit proof in the browser is optional.

## On-chain verification (Soroban)

Test environment (`soroban-sdk` 30 test host, same metering as the network):

| Call | CPU instructions | Memory | % of tx limit (400M CPU / 40 MiB) | Non-ZK CPU | Test |
|---|---|---|---|---|---|
| `nfa_verifier.verify` (UltraHonk ZK + decode 14 outputs) | 81,403,436 | 3,625,755 B | 20.4% / 8.6% | 61,975,758 | `cargo test -p nfa-verifier budget -- --nocapture` |
| `nfa_verifier.verify`, `gtb_credit` (GTBank body proof, 2^20) | 84,386,950 | 3,795,185 B | 21.1% / 9.0% | – | `cargo test -p nfa-verifier budget_verify_gtbank -- --nocapture` |
| `nfa_verifier.verify`, `opay_db` (Opay debit body proof, 2^20) | 84,363,284 | 3,794,375 B | 21.1% / 9.0% | – | `cargo test -p nfa-verifier budget_verify_opay -- --nocapture` |
| `nfa_escrow.release_with_proof` (verify + registry + nullifier + USDC transfer) | 82,269,554 | 4,010,609 B | 20.6% / 9.6% | 62,841,876 | `cargo test -p nfa-escrow real_testbank -- --nocapture` |

The testnet limits were read with `stellar network settings --network testnet` (`tx_max_instructions` 400,000,000, `tx_memory_limit` 41,943,040) on 2026-12-17.

## On testnet (real transactions)

| Transaction | Fee charged | Tx |
|---|---|---|
| `release_with_proof`, zero-knowledge proof (release v4, hosted desk) | 4,933,521 stroops (0.493 XLM) | [`63727d71…0a3b`](https://stellar.expert/explorer/testnet/tx/63727d71f8f17c738bbac2f87dafa77c1eaa53d7bfd05e54cbb050e30d610a3b) |
| `release_with_proof`, the seller's credit proof (release v4, sell deal) | 1,920,985 stroops (0.192 XLM) | [`9c31b0e3…6b64`](https://stellar.expert/explorer/testnet/tx/9c31b0e366c6fca7b10fd7fd84ab6b4f0e0c3a955e093534959a4dea31ed6b64) |
| `take_ad` with the staking-tier check (release v4) | 11,637,756 stroops (1.164 XLM) | [`34da59d8…52c4`](https://stellar.expert/explorer/testnet/tx/34da59d8a99f7a7f951b81898adf93066699a1ff7ca967d25e7fef24ddf052c4) |
| `release_with_proof`, zero-knowledge proof (v3) | 4,738,076 stroops (0.474 XLM) | [`21c5651dfa05d6682a6e7c11e664a2f1025bdb9cd4779622c846f05f6f91dbbe`](https://stellar.expert/explorer/testnet/tx/21c5651dfa05d6682a6e7c11e664a2f1025bdb9cd4779622c846f05f6f91dbbe) |
| `take_ad` (v3; creates the deal and its persistent entries, so most of the fee is rent) | 11,199,192 stroops (1.120 XLM) | [`a97e2cbba19f380d8c02886d5f4bfa45048717f2e67725c423596967d475f960`](https://stellar.expert/explorer/testnet/tx/a97e2cbba19f380d8c02886d5f4bfa45048717f2e67725c423596967d475f960) |
| `release_with_proof`, non-ZK proof (v1, history) | 3,565,161 stroops (0.357 XLM) | [`21fb234cde1a2fc02e028ae9553ea132a64268d39969aaf7fc326f69edbecb87`](https://stellar.expert/explorer/testnet/tx/21fb234cde1a2fc02e028ae9553ea132a64268d39969aaf7fc326f69edbecb87) |
| `take_ad` (v1, history) | 8,378,683 stroops (0.838 XLM) | [`001da315d09bdbc80136cf3a2a597c012472834d7b1a0357402916b54b2b0ac5`](https://stellar.expert/explorer/testnet/tx/001da315d09bdbc80136cf3a2a597c012472834d7b1a0357402916b54b2b0ac5) |

A circuit four times larger costs only ~4% more to verify: UltraHonk verification grows with log2 of the circuit size, not the size.

Activating a verification key on testnet is the expensive part now: `execute_key` for GTBank cost 341.7 XLM and `execute_circuit` ~1,700 XLM, almost all of it rent for the new persistent entries (D-033).

### Why one proof cost 425 XLM

Two GTBank proofs called the same contract function, six days apart:

| | ₦119 proof, 2026-12-22 18:30 UTC | ₦938 proof, 2026-12-28 10:32 UTC |
|---|---|---|
| Transaction | [`f48f8dce…4b83`](https://stellar.expert/explorer/testnet/tx/f48f8dceb49974b2ac54f1904038528e7096034f9030f343bdd76f5c430b4b83) | [`bb4d38d4…087a`](https://stellar.expert/explorer/testnet/tx/bb4d38d43577cecc25f9e60a91becd0053d7aad74a2973ce66e1c4f5812e087a) |
| Fee charged | 424.6891634 XLM | 0.1534059 XLM |
| **of which storage rent** | **424.6813890 XLM** | **0.1456410 XLM** |
| everything else | 0.0077744 XLM | 0.0077649 XLM |
| CPU instructions declared | 131,884,749 | 131,901,938 |
| Bytes written declared | 1,672 | 1,672 |
| Contract data stored by testnet at that ledger | 7.227 GB | 8.909 GB |

**Established from the ledger:** the whole difference is storage rent. The work and the bytes written were the same. The rent figure is `rent_fee_charged` in each transaction's ledger metadata.

**What raised the rent:** Stellar charges much steeper rent once stored contract data passes a target size. Testnet's target was 7 GB, and 7.227 GB was stored when the ₦119 proof ran. At 18:40:07 UTC, ten minutes later, ledger 6388230 raised the target to 9 GB. That is the only network upgrade in the 506 ledgers between this proof and the ₦639 one at 19:12, whose rent was 0.4329907 XLM although slightly more data was stored by then (7.246 GB).

**What we infer:** that crossing the target caused the high rent. It fits the network's published fee settings and the drop after the change, but the ledger records the amount charged, not a reason. Rent uses an average of recent sizes, and we didn't recompute the exact rate.

**How to repeat it:** Horizon and RPC no longer hold this metadata for the older transaction. It is in the public Stellar ledger archive, `s3://aws-public-blockchain/v1.1/stellar/ledgers/testnet/2025-12-18/`, ledgers 6388112, 6388230, 6388617 and 6486061; `stellar xdr decode --type LedgerCloseMetaBatch` reads them.

### Recent platform orders

The 25 most recent of each event on `nfa_attest`, up to 2026-12-30 11:32 UTC (TestBank and demo orders):

| Call | Lowest | Median | Highest |
|---|---|---|---|
| `open_order` | 0.202 XLM | 0.238 XLM | 0.273 XLM |
| `submit_proof` | 0.159 XLM | 0.166 XLM | 0.194 XLM |

The order recorded on 2026-12-17 cost 0.828 + 0.575 = 1.403 XLM. Mainnet has its own rent settings, and we haven't measured it.

Release v4, scripted E2E (`e2e:testnet`, local native proving): **14 s** from signing the alert to the confirmed release. Alert to release on the hosted desk (Railway, native bb), zero-knowledge: **9.2–12.2 s** from the alert arriving to the release submitted, of which witness 1.3–2.2 s and native proving 2.9–4.9 s (v3 deals 0, 2 and 4; `GET /jobs/:id` on the API). Non-ZK it was 8.5 s (deal 8). Alert to release in the scripted E2E, non-ZK: **19 s**, including witness generation (1.4 s), native proving (2.3 s) and two RPC round trips (`pnpm --filter @nofakealert/scripts e2e:testnet`).

## Contract sizes (release wasm, `stellar contract build`, v3)

| Contract | Bytes |
|---|---|
| nfa_escrow | 42,174 |
| nfa_verifier | 37,607 |
| nfa_match_fund | 18,376 |
| nfa_arbitration | 14,051 |
| nfa_registry | 10,432 |
