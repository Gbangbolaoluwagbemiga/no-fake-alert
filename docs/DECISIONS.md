# Decisions

Every non-obvious choice, with the date, the options considered and why. Newest last.

## D-001 Proof system: Noir + UltraHonk via Nethermind's Soroban verifier (2026-12-14)
- **Options:** (a) Noir/UltraHonk with `rs-soroban-ultrahonk`; (b) RISC Zero (Groth16-wrapped) with Stellar's RISC Zero verifier; (c) Circom + Groth16 on the BN254 host functions.
- **Chosen:** (a). It's audited (OpenZeppelin, 2026-09), already on soroban-sdk 30, and measured before the window: a header-only RSA-2048 DKIM proof costs ~60M CPU instructions to verify (~15% of the per-tx limit). (b) and (c) stay documented fallbacks; the escrow only talks to `nfa-verifier`, so switching wouldn't touch it.
- **Superseded in part by D-028 (2026-12-17): proofs are now zero-knowledge.** Original note: **Known limitation:** the verifier only supports the **non-ZK** UltraKeccak flavour, so proofs are not formally witness-hiding. The email never leaves the prover's device, but the README must not claim zero-knowledge privacy until the ZK flavour lands upstream (rs-soroban-ultrahonk PRs #118-#121). Mitigation: header-only templates keep the witness to a few signed headers.
- **2026-12-17 wording audit:** the app, README, skill.md and checkout had drifted into calling the proofs "zero-knowledge". All of it now says what's true: a Noir/UltraHonk proof of the bank's DKIM-signed email, verified on Stellar; the email is never sent or published; the chain holds only the proof and its public outputs. `verify-claims` now fails on any user-facing "zero-knowledge" (in source or on the live site) that isn't in a sentence saying the proofs aren't hiding yet.

## D-002 Verifier dependency pinned to a git commit (2026-12-14)
- crates.io `ultrahonk_soroban_verifier` 0.1.1 requires soroban-sdk ^28; our contracts use 30.
- Commit `84a8ced` is the 0.1.1 tag plus one commit that only bumps the SDK to 30 (manifests, CI, docs). We pin that exact rev.

## D-003 Vendor the Noir dependencies instead of zkemail.nr (2026-12-14)
- zkemail.nr v2.0.0 targets nargo beta.5 and fails on the verifier's beta.9 (81 errors). Its beta-11 port branch predates its v2.0.0 soundness fix (redc binding), and a stack of its header-parsing security fixes (#71-#85) is unmerged.
- **Chosen:** vendor only the primitives (noir_rsa, bignum, sha256, poseidon, sha1, sha512) with a minimal, documented beta.9 patch (`circuits/vendor/README.md`), and write our own header parsing in `circuits/lib` with those fixes built in and tested. Key hash covers the Barrett `redc` parameter (the v2.0.0 fix).

## D-004 Duplicate headers: count signed lines, not h= entries (2026-12-15)
- First version required each of from/subject/date/to to appear exactly once in `h=`. That would reject banks that **over-sign** (`h=from:from:...`), which is recommended DKIM practice.
- **Chosen:** require exactly one signed *line* per required header, scanning the signed bytes. This rejects real duplicates (T5), proves coverage (T6: the signed bytes are exactly the `h=` headers), and accepts over-signing. Cost: ~42k gates; the TESTBANK credit circuit is 223,576 gates (< 2^18).

## D-005 Reference is a secondary check; unique amount is the match (2026-12-15)
- The circuit outputs the narration as `reference` only if it is exactly `NFA-` + 6 uppercase letters/digits; otherwise 0.
- The escrow accepts `reference == 0` (narration missing or truncated, T26) and matches on the unique amount + recipient binding + time. A **non-zero reference that differs** from the deal's is rejected: it's an exact NFA reference for another deal, so the payment wasn't meant for this one. Teller holds such alerts for the merchant.

## D-006 TESTBANK's DKIM private key is committed as a public test key (2026-12-15)
- Judges must be able to run the whole flow without a Nigerian bank account, offline, with no secrets. That requires signing TESTBANK alerts whose key is registered on testnet.
- **Chosen:** commit the TESTBANK RSA key at `fixtures/testbank/keys/nfa2026.testbank-public-test-key.private.pem`, named and documented as public. TESTBANK is a fictional, testnet-only bank: anyone can forge a TESTBANK alert, by design, and it can only unlock testnet deals made against the `TESTBANK` registry entry. It would never be registered on mainnet (`docs/MAINNET.md`).
- No real bank key, email or secret is ever committed (`.gitignore` blocks `*.eml` and `*.pem` outside `fixtures/testbank/`).

## D-007 Header canonicalisation: relaxed only, for now (2026-12-15)
- Header-only proofs parse `name:value` lines, which is the relaxed form. The circuit enforces `c=relaxed...` so a simple-canonicalised signature can't be misparsed. If Gate 0 finds a bank using `c=simple` headers, its template will need a simple-mode parser (case-preserving names, `Name: value`).

## D-008 All money stays in the escrow; arbitration only decides (2026-12-15)
- **Options:** (a) arbitration holds both bonds and pays the winner and the arbiter; (b) the escrow holds principal and bonds, and arbitration calls `escrow.apply_ruling(deal, winner, arbiter)`.
- **Chosen:** (b). One contract moves funds, so funds conservation is checked in one place (property test `escrow_state_machine_invariants`), and a late credit can refund both bonds without a cross-contract refund dance. Arbitration is a pure decision contract: queue, random assignment, deadlines, evidence hashes.

## D-009 Bond and fee rules (2026-12-15)
- Flag bond = max(`min_bond`, `bond_bps` of the deal). Testnet: 2 USDC minimum, 5%.
- Teller-mode bonds come from the ad's `bond_reserve` and go back there; Classic-mode bonds come from and go back to the locker's wallet.
- Ruling: the winner gets their own bond back plus the loser's bond minus the arbiter fee (`arbiter_fee_bps`, 10% on testnet). A **default ruling** (payer never matched) and an **escalation** (no bonds) pay no fee.
- If no arbiter is eligible when the bond is matched, the dispute waits unassigned (anyone can call `reassign` later) instead of failing; failing would block the payer from matching and hand the locker a default win.

## D-010 Escrow unit tests use a mock verifier; one test uses the real one (2026-12-15)
- The debit circuit doesn't exist yet and each real proof takes seconds to generate, so the 45+ state-machine and threat-model tests drive `release_with_proof` / `claim_paid` through `MockVerifier`, which returns the facts a test registers for a proof blob. The registry and arbitration in those tests are real.
- `real_testbank_proof_releases_deal` runs the real UltraHonk verifier on a real proof of a DKIM-signed TESTBANK alert, and the testnet E2E (`scripts/e2e-testnet.ts`) proves a fresh alert for a contract-chosen amount. The verifier's own tests cover tampered proofs and edited public inputs.

## D-011 Testnet USDC comes from the testnet DEX (2026-12-15)
- Circle's testnet faucet is a captcha web form, which a script (or a judge's one-command run) can't use. The testnet DEX has XLM/USDC liquidity for Circle's testnet USDC (issuer `GBBD47IF…LFLA5`), so test merchants swap friendbot XLM for USDC with a path payment. Real Circle testnet USDC, no mock token.

## D-012 Name hashes are salted per ad for buy deals (2026-12-15)
- CLAUDE.md asks for a per-deal salt on name hashes. In buy deals the recipient (merchant) commits its name hash when creating the ad, before any deal exists, so the salt is per ad; the app shares it with each taker alongside the bank details. In sell deals the user supplies the hash per deal, so it is per deal. Debit binding by name is only used when a bank's debit alert shows no account digits.

## D-013 Testnet timelocks are 300 s (2026-12-15)
- Registry key additions and verifier circuit registrations are timelocked. 48 h on mainnet (`docs/MAINNET.md`); 300 s on testnet so the demo and judges' redeploys don't wait two days. Revocation is immediate in both. The deployed values are in `deployments/testnet.json`.

## D-014 The escrow reseeds the PRNG per deal before choosing the amount (2026-12-15)
- **Found on testnet:** the first `take_ad` against the deployed escrow trapped with "contract data key outside of the footprint". Soroban seeds `env.prng()` differently in simulation and in execution, so the random naira offset (and with it the `OpenAmount(merchant, kobo)` storage key) differed between the two runs. The footprint built during simulation didn't contain the key execution touched.
- **Options:** (a) pick the offset off-chain and pass it in, which gives the taker control of the amount; (b) reseed the PRNG from deal-specific data, so simulation and execution draw the same numbers; (c) commit-reveal across two transactions.
- **Chosen:** (b). `seed_for_deal` hashes `"nfa-deal" ‖ deal_id ‖ ad_id ‖ taker` with SHA-256 and seeds the PRNG with it before `unique_amount` and the reference are drawn. The offset only has to be unpredictable enough to avoid collisions with other open deals (16 retries, then `NoFreeAmount`); it is not a security secret, since the payer sees it anyway. A taker could grind addresses to influence the offset, but gains nothing: any amount is still checked against the uniqueness index and the proof must match it exactly.
- **Test:** `deal_amount_is_independent_of_host_prng_seed` sets two different base PRNG seeds and asserts the same deal gets the same amount and reference. It fails on the old code. On testnet the fixed escrow's `take_ad` succeeded (tx [`978d99bb…0c80`](https://stellar.expert/explorer/testnet/tx/978d99bb2a7a3ebb5fd5c96894e4d844ac53b252f980597add95ea6384370c80)) and the deal released with a real proof (`docs/EVIDENCE.md`).

## D-015 Our own fee relayer instead of SDF's public proxy (2026-12-16)
- Passkey smart accounts need someone to pay fees. SDF's testnet relayer proxy rejects requests from our origin (CORS allowlist), so `apps/api` exposes `/relayer`, speaking Smart Account Kit's `{ func, auth }` protocol.
- The relayer can't change what was authorised (the passkey signatures cover the call), so the risk is its own XLM and spam (T22). Defences: only escrow/arbitration user functions and smart-wallet deploys of the audited stellar-accounts v0.8.0 WASM; never token transfers or admin calls; per-IP, per-account and per-deal limits; a 2 XLM fee cap; one submission at a time. Tests: `apps/api/test/relayer.test.ts`.
- It pays from 4 channel accounts derived from the desk key with HMAC (one fewer secret to manage; testnet only). Each channel submits one transaction at a time and waits for it to land: Stellar keeps one pending transaction per source account and answers `TRY_AGAIN_LATER` to the next, which a parallel e2e run exposed (two wallet deploys at once, the second silently dropped). Submissions time out after 60 s.

## D-016 A hosted demo desk with its own Teller (2026-12-16)
- Judges can't run Teller against a Nigerian inbox, so the API hosts one TestBank merchant ("NFA Demo Desk") and its Teller. TestBank "transfers" email the desk a signed alert, which goes through exactly the same pipeline a merchant runs locally.
- Trade-off, stated in the README: the demo desk's merchant and Teller keys live in Railway env vars (never logged). A real merchant runs Teller locally with only the scoped teller key. The desk provisions itself (friendbot, DEX-bought USDC, ad, bond, liquidity), refunds its expired deals and tops up liquidity.

## D-017 Bundler module resolution for the TypeScript workspace (2026-12-16)
- Next.js (Turbopack) can't map `./x.js` specifiers to `.ts` sources in workspace packages. Everything runs through tsx, vitest or a bundler, so `tsconfig.base.json` uses `module: ESNext` and `moduleResolution: Bundler`, and imports are extensionless.

## D-018 Teller falls back to bb.js when the native prover fails (2026-12-16)
- On Railway, `bb` failed at first (it shells out to `jq` while fetching its CRS). The cause was fixed by installing `jq` in the image. Teller also now falls back to bb.js (WASM, same proof bytes, about 10 s), and logs the native error, so a deployment quirk delays a release instead of blocking it.

## D-019 The browser prover runs cross-origin isolated (2026-12-16)
- bb.js needs SharedArrayBuffer for threads, which needs COOP/COEP. `/testbank` and `/merchant` send `Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: credentialless`, and so do Next's static chunks (workers must match). This took a browser proof from single-threaded to 8 threads (13.8 s end to end).
- The circuit served to browsers (`apps/web/public/circuits`) is a copy without debug data; CI fails if its bytecode differs from a fresh `nargo compile`.

## D-020 Short testnet windows, and the hosted desk on linux/arm64 (2026-12-16)
- **Windows.** On testnet the escrow runs with `window_teller` 600 s, `window_classic` 900 s, `auto_flag_after` 180 s and `escalate_after` 1800 s (mainnet defaults: 2 h, 4 h, 30 min, 24 h), set through `set_config` (tx [`b5fa98b0…`](https://stellar.expert/explorer/testnet/tx/b5fa98b05c565d2177d53c5c370c1165323a3806eb114f11f237054c02ab05b4)). The rules are identical; only the numbers shrink, so a judge can watch an auto-flag, a default and an escalation in minutes. `scripts/deploy-testnet.sh` uses the same values.
- **bb on linux/arm64.** Aztec publishes no `bb` 0.87.0 build for linux/arm64 (checked against the release's asset list), which is what Docker on Apple Silicon runs. The installer pins and checks `nargo` for aarch64 and skips `bb` there; Teller and the demo school prove with bb.js, whose proofs are byte-identical (D-018). On x86_64 Linux and on macOS the native `bb` is used.

## D-021 A second app on verify_naira_payment: the Naira Match Fund (2026-12-16)
- **Why:** "proof of naira payment is a building block" is a claim; a second contract that isn't a P2P market proves it. `contracts/nfa-match-fund` lets a sponsor's USDC match naira donations to a beneficiary's bank account. It contains no bank logic: one `verify_naira_payment` call, then `consume_nullifier` on the shared verifier.
- **Choices:** credit proofs only (the beneficiary's own alert shows the money arrived; a donor's debit could be reversed, and there is no dispute layer here). The beneficiary's alert-address commitment is required at campaign creation (T30). A pledge fixes the exact amount and a `not_before` time, so old transfers can't be replayed in. The reference uses the same `NFA-XXXXXX` shape because it's the only narration the circuits pack as a reference.
- **Shared nullifiers:** the fund must be allowlisted on `nfa-verifier` (`set_consumer`); one alert can then settle at most one thing across the escrow and every campaign. Not allowlisted → `NotAConsumer`, and nothing is paid (tested).
- **Hosted demo:** the API runs a demo sponsor and a fictional school whose "Teller" proves the school's TestBank credit alert and calls `settle`. Its keys derive from the desk key (testnet only).

## D-022 One submission at a time per account, and ads pause when their Teller stops (2026-12-16)
- A parallel production e2e run failed at the faucet: the desk account's faucet transfer, liquidity top-up and refunds were submitted concurrently and collided on the account's sequence number. All API submissions now go through `serial(account, …)` (one at a time per key) with retries for `TRY_AGAIN_LATER` and stale sequence numbers. Tests: `apps/api/test/serial.test.ts`.
- Every local run (`docker compose up`) creates its own desk on the shared testnet escrow. When that machine stops, an ad with no live Teller would stay listed. The API now pauses its desk ad on SIGTERM/SIGINT and reactivates the same ad on start (verified on testnet: pause tx [`ba8d0ed1…`](https://stellar.expert/explorer/testnet/tx/ba8d0ed183dad1a9c5fdf5d0949fe90b4473ceeb5a4b49eb46ece53f5a80f18c), reactivation of ad 8), and the market lists only merchants whose Teller heartbeat is under 20 minutes old unless the user opts in.

## D-023 Teller chat: commands are rule-based, the LLM only talks (2026-12-16)
- Telegram (grammY, long polling so it runs behind NAT). The chat module receives a read-only model (metrics, deal reads, reputation) and has no signer or writer, so neither a chat message nor an LLM reply can move money (T21 tests). Pause, resume and approve reply with a dashboard link: those need the merchant key, which Teller never holds (T32).
- Free text goes to Claude (`claude-opus-5-5`, low effort, no tools, server-side refusal fallback) with an email-free context of numbers and deal states. Its reply is returned as text and never parsed as a command. Without an Anthropic credential the bot answers commands only.
- **Not verified live:** no Anthropic credential or Telegram bot token was available on the build machine. The chat logic is unit-tested with fakes; the live bot needs the owner's tokens.

## D-024 The escrow's admin can no longer swap the contracts that decide payouts (2026-12-16)
- **Found while writing docs/MAINNET.md:** `set_config` let the escrow admin replace the verifier, registry or arbitration address at any time. An admin (or a stolen admin key) could point the escrow at a verifier that accepts anything and release every open deal to themselves. That is an admin backdoor to user funds, which CLAUDE.md §4.2 forbids.
- **Fix:** the verifier and registry are fixed at deployment; arbitration can be set once (it starts unset because the escrow and arbitration contracts are deployed against each other). `ConfigLocked` (#36) otherwise. Windows have minimums and bonds and fees have maximums (`BadConfig`, #37; windows got maximums in D-046) so a config change can't make defaults instant or bonds confiscatory. The constructor applies the same bounds. Tests: `admin_cannot_swap_the_verifier_registry_or_arbitration`, `config_bounds_keep_windows_and_bonds_sane`.
- **Redeployed** escrow v2 `CCXL6WXF…BB4DD` and arbitration v2 `CDGXE6U4…7KLU` against the same verifier and registry; the verifier no longer accepts the v1 escrow as a consumer (tx [`71444433…`](https://stellar.expert/explorer/testnet/tx/7144443330a7c06803d9c51366b552f16f1059693e53accfc6555e60aa105ad2)), and the demo arbiter was registered (tx [`05d74fdd…`](https://stellar.expert/explorer/testnet/tx/05d74fddf34e0029786f85a2709efd432a2f0e4a455da673fc0abd742c1ccec1)). Checked on testnet: a simulated `set_config` that swaps the verifier fails with `Error(Contract, #36)`.
- **Cost:** deals made on v1 stay readable on stellar.expert but not in the app's proof explorer, which reads v2. `docs/EVIDENCE.md` marks which transactions ran on v1.

## D-025 Selling USDC: the desk pays naira and proves its own debit (2026-12-16)
- **What:** the second direction, on the same role-agnostic escrow. The seller locks USDC with `take_ad` and names their own account as the naira recipient (stored on the deal, T34). The hosted desk has a sell ad (`side = SellAsset`, ₦1,580/USDC). It pays through TestBank, proves the debit alert natively and calls `claim_paid`, which starts the Classic default timer (T14, T31). The seller then has three options: release by hand, prove their own credit alert to release, or flag "not received" with a bond the desk must match (T16, T17).
- **The seller's alert address:**
  - The demo inbox is derived from the wallet (`<first 12 chars>@user.testbank.nfa`), so the desk knows where to send the credit alert.
  - The salt is random and kept only in the seller's browser (`localStorage`). The on-chain `email_hash` can't be linked to the address without it.
  - The salt also lets the seller prove their own credit alert, so even the seller's release can be backed by the bank's signature.
- **Name binding is left out (zero) for sell deals.** The debit proof binds by the recipient's last 4 digits (T31). A salted name hash needs the payer to know the name and the salt, which the demo doesn't share.
- **Classic mode always:** the seller has no Teller. A desk that proves a debit and then waits out the window (15 minutes on testnet, D-020) gets the USDC only if the seller never objects.
- **Verified live:** `pnpm --filter @nofakealert/api e2e:sell` against a local API on testnet passed in 91 s. Deal 6: the desk proved its debit (tx [`ba4b8b4e…`](https://stellar.expert/explorer/testnet/tx/ba4b8b4ed56d5afc090c5f3ec32738d028af28bba80a3285b04838839bf7c840)) and the seller's own credit proof released it (tx [`1f912293…`](https://stellar.expert/explorer/testnet/tx/1f912293ea679c4caeded5f52af322b1a7fd19121855ebc258dde1d811252275)). Deal 7: the seller flagged with a bond (tx [`0c173485…`](https://stellar.expert/explorer/testnet/tx/0c173485db6e2c8979dc89d17122046f998df3cf6e6730e5a322da85da35dc85)) and the desk matched it (2 USDC each side). Deal 5 was left unanswered: after the 15-minute window the desk called `finalize_default` (tx [`5862b02e…`](https://stellar.expert/explorer/testnet/tx/5862b02e3542f92cf60919daa8916aebf2c13f8653651216f7207c3db81a4e43)). The browser flow (`apps/web/e2e/sell.spec.ts`) also passes against a local stack.

## D-026 Pidgin English, and a PWA (2026-12-16)
- **Pidgin was removed on 2026-12-30 (D-058).** The notes on it below are kept as history.
- **i18n:** a small in-house dictionary (`apps/web/src/lib/i18n.tsx`) rather than a framework.
  - **Covered:** the header, landing hero, market, buy/sell dialogs and the deal page's pay panel, which is the path a first-time buyer walks. Other screens fall back to English per string, never to a raw key.
  - **Persistence:** the choice is stored on the device. The server always renders English, and the saved choice applies after hydration (`useSyncExternalStore`), so there is no mismatch.
  - **Reviewed:** the Pidgin strings were written for the app and reviewed by a native speaker (the owner) on 2026-12-23.
- **PWA:**
  - **Service worker:** hand-written (`public/sw.js`), about 100 lines whose caching rules can be read and checked: pages network-first with an 8 s budget and an offline page; hashed bundles cache-first; circuits revalidated (a stale circuit would make proofs the verifier rejects); API and RPC never cached.
  - **Push:** Web Push per deal, triggered by the indexer. VAPID keys are derived from the server secret.
  - **Fixed 2026-12-17:** the first service worker served every `/_next/static/` request cache-first, including the prover worker's own `importScripts`. On a controlled, cross-origin-isolated page, bb.js then never finished a proof: in-browser proving was broken on production from the PWA commit until this fix. Now only the page's own assets are cached (by destination, and not when the referrer is a worker script). Worker scripts and wasm go to the network. A regression test proves twice, the second time with the page controlled and the cache warm; it fails on the old worker.
- Found on the way: the hero headline's words were separate spans with CSS spacing, so its text, and what a screen reader reads, was "Fakealertsendhere." Real spaces now.

## D-027 Merchant onboarding: ads unlock only after one alert passes the buyer's checks (2026-12-16)
- **Context:** CLAUDE.md §4.10 #3. Before this, a merchant could publish an ad with a typo in their alert inbox; every buyer's payment would then be unprovable (the `to_hash` would never match) and each deal would fall to a manual release or a dispute.
- **Options:**
  - a checklist the merchant ticks;
  - a server-side check of an uploaded alert;
  - run the real path in the browser.
- **Choice:** the real path, in the browser. The merchant either asks TestBank for a ₦1.00 alert to their inbox or drops their own `.eml`. The wizard then runs, in order, stopping at the first failure:
  1. bank template (a `d=` in the registry; shared-provider-only signatures are named as such);
  2. a single `To:` equal to the ad's inbox (T30);
  3. the DKIM signature, with WebCrypto (T3);
  4. the proof, in a Web Worker;
  5. a read-only simulation of `nfa_verifier.verify`;
  6. `to_hash` equal to the salted hash the ad will store;
  7. account last 4;
  8. `nfa_registry.is_valid` at the alert's date.
- **How it's enforced:** a pass is tied to a fingerprint of the inbox, last 4, name and both salts. Editing any of them locks "Create ad" again.
- **Why not server-side:** a real alert must never leave the device (§4.3, T20). The only network calls carry the proof and public outputs.
- **What it doesn't do:** it doesn't stop a merchant calling `create_ad` directly. It's a UX guard against misconfiguration, not a contract rule; the contract's checks on every payment are unchanged.

## D-028 Zero-knowledge proofs: move to the ZK flavour (nargo 1.0.0 + bb 6.1.0) (2026-12-17)
- **Upstream status (checked 2026-12-17):** rs-soroban-ultrahonk PRs #118–#121 merged into `develop` on 2026-12-14/15. The verifier now accepts `UltraKeccakFlavor` (non-ZK) and `UltraKeccakZKFlavor` (ZK), chosen with `UltraHonkVerifier::new(env, Flavour::Zk, vk)`. It's on soroban-sdk 30, with the toolchain pinned to **Noir 1.0.0 and bb 6.1.0**. The browser package for bb 6.1.0 is `@aztec-foundation/bb.js`: it's the name in AztecProtocol's own source at tag v6.1.0, published by Aztec's foundation npm account.
- **Spike (scratch, nothing shipped):**
  - nargo 1.0.0 and bb 6.1.0 were installed beside the pinned tools, each archive checked against upstream's SHA-256.
  - Our circuits compile on nargo 1.0.0 once the vendored libraries move to the set zkpassport/noir_rsa v0.12.1 pins: zkpassport/noir-bignum v0.11.0-1, sha256 v0.3.0, sha512 v0.2.0, sha1 v0.11 and poseidon v0.3.0. Only one line of our own code changed (`sha256_var` takes a `u32` length).
  - **All 37 circuit tests pass**, every negative case included.
- **Measured on the TestBank credit fixture:**

  | | Non-ZK (live today) | ZK |
  |---|---|---|
  | Native proving | 2.3 s | **1.41 s**, 430 MB peak |
  | Proof size | 14,592 B | **9,536 B** |
  | On-chain verify | ~60M CPU | **81.3M CPU** (≈20% of the 400M tx limit), 3.6 MB memory |

  A proof checked against an edited public output is rejected.
- **A change that matters:** bignum v0.11 uses 6 Barrett overflow bits (we used 4), so `redc = floor(2^(2·bits+6) / n)`. `key_hash` covers `redc`, so the TestBank key hash changes and must be re-proposed through the registry timelock. Also, bignum v0.11 no longer trusts `redc` in constrained code (a wrong value only breaks witness generation), which makes the old "bad redc" risk moot.
- **Caveat:** the ZK code postdates the OpenZeppelin audit (the audited commit is from Aug 2026). We pin a `develop` commit, say it's unaudited in the README and MAINNET.md, and keep the non-ZK route registrable so a ZK-specific bug can be routed around.
- **Plan:**
  1. Circuits, vendor, prover (native and browser), toolchain, CI and Docker, all moved to 1.0.0 / 6.1.0.
  2. `nfa-verifier` with a flavour per circuit, ZK for both TestBank circuits.
  3. One contract release that also carries the Scout fixes: the escrow is locked to its verifier (D-024), so it's redeployed with it.
  4. Re-run every flow on the new contracts for fresh evidence.
  5. Only then do the README and app say "zero-knowledge". Old transactions stay listed as history.
- **Done (2026-12-17), all five steps:**
  - `CircuitInfo.proof_system` (`UltraHonkKeccak` | `UltraHonkKeccakZk`) is fixed by the timelocked registration and picks the verifier flavour; a mislabelled key doesn't verify (test `records_the_proof_system_and_rejects_a_mislabelled_one`).
  - Release v3 on testnet: verifier `CCFQVQL6…HYU2E` (both TestBank circuits registered as ZK; their vks are derived from source by `deploy-testnet.sh`), escrow `CBRCERVB…5OQPW`, arbitration `CC47L66B…TPPIG` (Scout fix), match fund `CB5OAAB6…SGBJA`. The registry is kept: the new key hash went through the timelock and the old encoding was revoked.
  - The production browser suite passed 20 of 20 on v3 (one spec fixed: it looked its deal up by scanning recent deals, which raced with parallel specs; it now uses the id `take_ad` returns). Every flow's transaction is in docs/EVIDENCE.md.
  - Measured on v3: `release_with_proof` 82.3M CPU (20.6% of the 400M limit), fees 0.18–0.47 XLM; browser proof 15.1 s cold / 6.0 s warm; hosted desk alert → release 9–12 s.
  - `verify-claims` now enforces the new rule: user-facing text may say zero-knowledge, must not repeat the retired "not zero-knowledge" wording, and the README must state that the ZK verifier code is unaudited.

## D-029 Release v4 (v0.4.2): staking tiers, EURC, CCTP deposits, CI-built contracts, 2-of-3 admin (2026-12-17)
- **Staking tiers (§4.9).** `Config.tiers` is an ascending list of `{min_reserve, max_deal}`; an ad's bond reserve picks its tier, and `take_ad` refuses a deal above the tier cap with `AboveTierLimit` (#38). `ad_tier` is a view the market uses for the badge and ranking (desk, then tier, then verified trades, then rate). Testnet tiers: Starter 0 → 25, Verified 20 → 100, Pro 100 → 1,000. Why the bond reserve and not a separate stake: it is already the money a merchant loses to a bad "not received" flag, so a bigger reserve is real skin in the game, not a number. The desk restores its reserve after auto-flags, so its advertised limit stays true.
- **EURC.** Circle's testnet EURC (issuer `GB3Q6QDZ…NM2ZTVO`, home domain circle.com) is an allowed asset; ads carry their asset and the UI, receipts and PDF follow it. **Correction:** I first read the testnet XLM/EURC order book as having EURC for sale. It doesn't: its asks sell XLM, and Horizon's pathfinder turns 10 USDC into 0.0000005 EURC (checked 2026-12-17). So the desk does not buy EURC; its EURC ad opens once EURC from Circle's public faucet (a web form, one drip a day) is sent to the desk merchant, and `/healthz` says so (`eurcError`).
- **USDT0: not offered.** Tether has no Stellar testnet deployment, and a self-issued token named USDT0 would be a fake.
- **CCTP V2 deposits (§4.10.9).** Circle's Stellar forwarder (`CA66Q2WF…4VSZ`, domain 27) mints and forwards to the strkey carried in the hook data, so the merchant's wallet is the recipient and our API only relays `mint_and_forward(message, attestation)`, which needs no authorization. `POST /cctp/claim` fetches the attestation from Circle's sandbox (Iris), checks the message's recipient matches the request, and submits it. Not run end to end: it needs a Sepolia key with test USDC. Tested on a real Sepolia→Stellar message; live probes show the forwarder refuses a replay (`#6908`) and a corrupted attestation (`#6002`).
- **CI-built contracts.** `release-contracts.yml` builds all five contracts in GitHub Actions (Rust 1.97.1, stellar-cli 30.0.1, `--meta source_repo/source_ref/home_domain`), publishes them with SHA256SUMS, and attests them. `deploy-release.sh` deploys only those files after checking the sums. The stellar-expert reusable workflow was tried first and failed: it pins stellar-cli 28.1, and soroban-sdk 30 needs ≥ 30. **GitHub artifact attestations are not available for private user-owned repositories,** so the attest step runs only when the repo is public; until then `scripts/verify-wasm.sh <tag>` rebuilds the tag locally and compares hashes with `stellar contract fetch` (all five match for v0.4.2).
- **2-of-3 admin (T13).** A classic Stellar account with master weight 0, three ed25519 signers of weight 1 and thresholds 2/2/2 is the admin of the verifier, registry, escrow and arbitration. Soroban checks the account's signers natively, so no custom multisig contract is needed. `scripts/multisig-admin.ts` builds the auth entry and collects signatures. On testnet the three signer keys sit in one private file (mode 600, outside the repo); on mainnet each is a different person. The match fund has no admin role at all.
- **Deployment-scoped API store.** Every release restarts deal ids at 0, so the API's Postgres events, jobs, evidence, push subscriptions and indexer cursor are now keyed by the escrow contract id. Without it, deal 0 of v4 would have shown v3's deal 0 timeline. Checked live: after the redeploy, deal 0's timeline held only the v4 transactions.
- **Results:** 96 contract tests, 128 TypeScript tests (+4 skipped), production Playwright 20/20 (agent discovery passed on a rerun once skill.md carried the v4 ids), `e2e:testnet` on v4 (tier refusal, stake, ZK release in 14 s). Every transaction is in docs/EVIDENCE.md.
- **Attested (2026-12-17, after the owner made the repository public).** A re-run of the release workflow can't attest an old tag (the event still says private, and the release already exists), so `release-contracts.yml` gained a `workflow_dispatch` path: it checks out the tag, rebuilds, **fails unless the bytes equal the published SHA256SUMS**, then attests; it never replaces a release. [Run 50071756674](https://github.com/Gbangbolaoluwagbemiga/no-fake-alert/actions/runs/50071756674) passed. `gh attestation verify` succeeds on the wasm fetched from testnet for all five contracts and fails (exit 1) on a modified copy. The certificate names the workflow run on `main` (`dd4052b`), which built tag v0.4.2. The stellar.expert verified-source badge is not shown yet.

## D-030 Proof of payment for every P2P platform: `nfa-attest` (2026-12-17)
- **Why.** The owner doesn't want NFA to compete as one more naira P2P marketplace. The problem (fake alerts) belongs to every platform, OTC desk and merchant that settles naira. So the core product is now **proof of naira payment as a public service**: platforms keep their users, their order books and their own escrow, and ask NFA one question, "did this order's naira arrive?" The NFA marketplace stays as the reference app that proves the full design (both proofs, disputes, staking).
- **Options considered.**
  1. Tell platforms to use `nfa-interface` in their own Soroban contract. Fine for Stellar-native escrows, but most P2P platforms run custodial, off-chain order books. They would also each keep their own nullifier and amount rules, so an alert could still be used once per platform.
  2. A hosted API that verifies proofs off-chain and signs "paid". Rejected: that is a trusted backend signature, the very thing CLAUDE.md forbids.
  3. **Chosen:** a verify-only contract with no funds and no admin. It shares the verifier's nullifier set with the escrow and the match fund, plus a global open-amount index keyed by recipient. A platform reads the on-chain result directly, or takes the API's webhook as a convenience.
- **Design.**
  - The platform signs `open_order`. Anyone can call `submit_proof`. The order's terms are fixed when it opens, so a relayer can't redirect a result (T11).
  - Recipient binding works as in the escrow (T30): the salted alert-inbox hash, or account digits for BodyAccount templates.
  - `recipient_key = sha256(bank, email_hash, last4)`, so two platforms that list the same merchant share one amount namespace (T36 across platforms).
  - The contract stores status before the nullifier call (T24). A failure while consuming the nullifier reverts everything.
- **Layout.** A sixth contract crate, `contracts/nfa-attest`, and `scripts/deploy-attest.sh`, which deploys it and has the multisig allowlist it. This file records that layout change, as section 2.1 requires.
- **Release pipeline.** The first testnet instances were built locally. Since release v0.5.0 the contract comes from the attested CI build (D-031).
- **Result.** 11 unit tests (12 after the redeploy below), including a real TestBank proof through the real verifier: 81.9M CPU instructions and 3.8 MB of memory. `e2e:attest` on testnet covers: open, refusal of a cross-platform amount collision (#7), proof verified 16 s after the alert, refusal of reuse on a second platform (#110), and cancel. The transactions are in docs/EVIDENCE.md.
- **Redeploy the same day.** Teller needs to find which order an incoming alert pays, and the first contract had no lookup. `order_for_amount(bank, inbox hash, last4, amount)` was added (12 tests now). The old instance was removed as a verifier consumer by the multisig; its transactions stay as history.
- **Any-platform Teller.** When an alert matches no escrow deal, Teller looks for an open attest order to the merchant for that exact amount, then proves it and submits it. If an alert matches both an escrow deal and a platform order (each contract keeps amounts unique only on its own), Teller holds it for the merchant instead of guessing. Tests: `apps/teller/test/any-platform.test.ts`.
- **API.** `/v1` reads orders and stats from the chain. A platform registers a webhook by signing `nfa-webhook-register:v1:<platform>:<url>:<ts>` with its own key. Deliveries are HMAC-SHA256 signed (`nfa-signature: t=…,v1=…`, 5-minute tolerance) and retried on 5xx. URLs must be https and resolve to public addresses, re-checked before every delivery (no SSRF). The relayer sponsors `open_order`, `cancel_order` and `submit_proof`. Found while testing: RPC `getEvents` takes at most 5 contract ids per filter, so with six contracts the indexer now splits them.
- **Honesty.** No platform has agreed to integrate. Docs say "designed for platforms to integrate", and the demo platforms are fictional.

## D-031 Release v0.5.0: nfa-attest from the attested CI build (2026-12-17)

- **Why.** Every other contract was deployed from wasm built and attested by `release-contracts.yml`; the platform contract, now the headline, was not.
- **What.** The workflow builds six contracts. `scripts/deploy-attest.sh v0.5.0` downloads `nfa_attest.wasm` from the release, checks its SHA256SUMS line, `gh attestation verify` and the `source_ref: v0.5.0` meta, deploys it, has the 2-of-3 multisig allowlist it and revoke the previous instance. Only nfa-attest was redeployed. A tag is stamped into each wasm, so rebuilding the five unchanged contracts at v0.5.0 gives new hashes: they stay on v0.4.2, and `deployments/testnet.json` records a tag per contract (`releases`). `scripts/verify-wasm.sh` with no argument rebuilds each contract at its own tag.
- **Reproducibility, measured.** A rerun of the release workflow (`workflow_dispatch`, tag v0.5.0) rebuilt all six on a fresh Linux x86_64 runner and they equal the published SHA256SUMS. On macOS arm64 the five v0.4.2 contracts and the other five v0.5.0 contracts rebuild byte for byte, but nfa-attest comes out with the same size and metadata and a different function order (two local builds agree with each other). The cause isn't found yet. Until it is, check nfa-attest with `gh attestation verify` or a Linux rebuild.
- **Old instance.** `CBEYDDBG…RST3` (same source, local build) lost its consumer right; its transactions stay as history in EVIDENCE.

## D-032 Slim navigation; trading kept as the reference app; alert receipts for traders (2026-12-18)

- **Why.** The product is proof of naira payment for other platforms, but the header still listed every marketplace page (market, merchant, proofs, disputes, arbiter, fund), so the site read as one more P2P exchange. Traders who stay on their own platform had nothing to use.
- **Navigation.** Main nav: For platforms, Verify an alert, Developers, Stats. The marketplace pages are unchanged and still tested; they sit under *Reference app* in the footer, and a second nav strip (with the wallet button) appears only on those pages. Nothing was deleted: the escrow, both proofs and bonded disputes are the full design running end to end.
- **Verify an alert.** `/verify` loads a bank alert (file, paste, or a TestBank demo alert), checks DKIM with WebCrypto, makes the same Noir proof in the browser (the email never leaves the device) and publishes a receipt with `POST /receipts`. `/r/<id>` fetches the proof bytes and calls `verifier.verify`, `registry.is_valid` and `is_nullifier_used` from the viewer's browser (SDK `checkReceipt`).
- **Trust model.** The API is storage, not a judge. It refuses proofs the verifier rejects (to stop junk), but the verdict a counterparty sees comes from Stellar in their own browser, so the API can't fake or alter one. Receipt ids are content hashes. Limits: 20 new receipts per IP per hour, 32 KiB proof, 64 public inputs, 50 receipts per alert.
- **What a receipt doesn't do.** It spends nothing on-chain, so one alert can back several receipts. Each receipt lists the others made from the same alert and warns when there are any (T46). A receipt only shows the recipient's last 4 digits (debit alerts) or the receiving account (credit), not names. For "this alert pays exactly one order", platforms use `nfa_attest`.
- **Supported banks.** TestBank only, until a real bank's template passes Gate 0. The page says so; other emails get an honest "not supported yet".
- **Also.** `/testbank/alert` accepts `kind: "debit"` (with `recipientLast4`, `recipientName`), so the demo can make the payer's alert.

## D-033 GTBank: a body proof, and fee-bumped activation on testnet (2026-12-22)

- **Gate 0.** A real GTBank credit alert: `d=gtbank.com`, `s=mail4`, RSA-1024, `c=relaxed/relaxed`, no `l=`, `to` in `h=`. The subject is always "Transaction Notification", so a header-only proof can't show the amount (docs/BANKS.md).
- **Options.** (a) Header-only: impossible, the amount isn't in a header. (b) Hash the whole body in the circuit: ~4.8 KB canonical body, too many gates. (c) **Partial SHA-256:** hash everything before the CREDIT sentence outside the circuit (whole 64-byte blocks) and pass the midstate; the circuit pads and hashes only the tail and must reproduce `bh=`. Chose (c). The vendored `partial_sha256_var_end` was not used: we couldn't confirm it handles a tail starting mid-message, so `circuits/lib/src/body.nr` builds the tail on `std::hash::sha256_compression` with its own known-answer tests.
- **Sender text.** GTBank copies the sender's narration into the signed body, so a payer could type a fake Amount row. The circuit matches the bank's fixed CREDIT/account literal (569 bytes) at an offset below 2,048 bytes (before any sender cell), the fixed Amount row (87 bytes), requires the Amount label exactly once in the tail, and digits-only amounts (T48, T49).
- **Cost.** 797,407 gates (2^20), native proof 7.2 s, 1.4 GB peak; on-chain verify 84.4M CPU (21% of the limit), barely more than TestBank's 81.4M.
- **Testnet rent.** Activating GTBank's key cost 341.7 XLM and its verification key ~1,700 XLM of rent. A transaction's fee field is a uint32 (at most ~429 XLM), so `execute_circuit` couldn't be sent normally. The Soroban resource fee and a fee-bump's outer fee are int64, so `scripts/multisig-admin.ts` now sends such calls as a fee-bump paid by fresh friendbot accounts (automatic above the uint32 room; `NFA_FEE_BUMP=always` forces it for testing). Execution is permissionless after the timelock, so no governance key is involved in paying.
- **Browser.** GTBank isn't offered on `/verify` in the browser yet: the 2^20 proving key needs well over a gigabyte in a tab. Teller and `scripts/prove-alert.ts` prove it natively.

## D-034 Didit KYC adapter next to the labelled mock (2026-12-22)

- **Owner's choice:** Didit workflow = ID document + liveness (no BVN lookup).
- **Trust.** The browser never sees the API key. A verdict counts only when our API reads it from `GET /v3/session/{id}/decision/` with its own key, for a session this API opened, whose `vendor_data` is the address that opened it. The redirect's `status` is ignored; a webhook is a cue to re-read, accepted only with a valid `X-Signature-V2` (HMAC-SHA256 over Didit's canonical JSON, checked against Python's reference output) within 5 minutes, deduplicated on `event_id` and marked only once handled, so a delivery during a Didit outage is retried.
- **Coexistence.** The mock stays for judges (no Didit account needed) and is labelled; Didit appears whenever its three settings are present. A Didit record replaces a mock one; a newer approved Didit session replaces an older one.
- **Known limit.** Opening a session doesn't prove the caller controls the address (passkey smart accounts can't sign a plain message cheaply). The worst case is a wrong name on someone's address, which only holds their trades for review (T19 never moves or blocks funds).
- **Live:** connected with a live Didit key on 2026-12-26; the first real ID check was completed on the hosted site on 2026-12-28. The automated tests run against a stand-in for Didit's API.

## D-035 Testnet rent spike: fee-bump fallback everywhere, friendbot top-ups (2026-12-22)

- **What happened.** Testnet's total contract state passed its 7 GB target (`soroban_state_target_size_bytes`), and rent past the target grows by `soroban_state_rent_fee_growth_factor` 5,000. Creating a persistent entry, which every new order, deal and nullifier does, cost hundreds of testnet XLM on 2026-12-22 (`open_order` 795.6 XLM, `submit_proof` 424.7 XLM), against ~1.4 XLM per verified order on 2026-12-17. ~~The rate comes from a moving average of state size, so it varies through the day~~ **Corrected 2026-12-30:** a simulation at 19:50 asked ~1 XLM for the same call because testnet raised its target from 7 GB to 9 GB at 18:40:07 UTC (ledger 6388230), not because the average moved ([evidence](BENCHMARKS.md#why-one-proof-cost-425-xlm)). Mainnet has its own, separate settings.
- **Why it broke things.** A transaction's fee field is a uint32 (≤ ~429 XLM), so stellar-sdk refuses to build such calls, and the relayer's 2 XLM cap refused them too. The hosted desk, the demo platforms and passkey users would all have failed on writes.
- **Fix, in one place.** `@nofakealert/sdk` `sendWithFeeBumpFallback`: try the normal path, and on the uint32 refusal rebuild the same call unsimulated (the SDK clients skip simulation while it does), then send it as a fee-bump whose inner transaction carries the real int64 resource fee. Used by the API's `submit`, Teller's chain calls and (as `sendHostFunctionWithFeeBump`) the relayer. The web's passkey wallet builds writes unsimulated, simulates them itself, and on the refusal passkey-signs the auth entries and posts `{ func, auth }` to our relayer, which pays by fee-bump. Proven on-chain by a live SDK test (plain path refused, fee-bump succeeded, result parsed) and by the real GTBank verification (D-033).
- **Funding.** The API tops up every account it pays from (desk, Teller, arbiter, fund, relayer channels, demo platforms) every 5 minutes on testnet: a fresh friendbot account (10,000 XLM) merged into any that falls below 4,000 XLM. Only the fresh account signs the merge.
- **Relayer cap (T22).** 2 XLM stays the cap everywhere except testnet, where it's 1,500 XLM while rent is like this. Testnet XLM is free, and the per-IP, per-account and per-deal limits still bound spend.
- **Not changed:** the contracts. Their 120-day TTL extension (`TTL_EXTEND`) is a large part of the rent; lowering it would cut testnet cost but means redeploying and re-attesting every contract days before the freeze. Recorded for mainnet planning (docs/MAINNET.md).

## D-036 Alerts forwarded to the Telegram bot, opt-in (2026-12-22)
- **Context:** merchants asked how to verify a payment "on Telegram". Screenshots can't be proven (T1), but the signed `.eml` can.
- **Options:** (a) accept `.eml` uploads by default; (b) accept them only when the merchant turns it on; (c) don't offer it.
- **Choice:** (b). Uploading means the email passes through Telegram's servers, which breaks "the email never leaves your machine" (T20) for merchants who use it. Off unless `TELEGRAM_ACCEPT_EML=true`; when off, the bot explains the trade-off. Only the merchant's chat is accepted; proving stays local; the email is not written to disk or logged. Screenshots and photos get a reply saying why they can't be proven.
- **Tests:** `apps/teller/test/telegram-eml.test.ts` (6).

## D-037 One shared Telegram bot for everyone, run by the API (2026-12-22)
- **Context:** Teller's bot served exactly one merchant (one chat id in its env) and only while that merchant's machine ran. Buyers, other merchants, arbiters and platforms had no way to get updates.
- **Choice:** the API runs one bot (long polling, one instance). A chat follows Stellar addresses through one-time 10-minute codes; the indexer's on-chain events decide who hears what (locker, payer, assigned arbiter, platform). Teller moves to "shared-bot mode": it signs its own alerts with the scoped `teller_signer` key and the API checks that key against the ad on-chain before delivering to the merchant's private chat.
- **Why public links need no wallet signature:** a public link only ever carries facts that are already public on-chain (amounts, states, references, links); following an address reveals nothing stellar.expert doesn't. Passkey smart accounts can't sign a plain message without extra on-chain machinery, so asking for one would add friction and no privacy. Anything from a bank email (Teller's held or failed alerts) goes only to a chat the Teller key vouched for.
- **The `.eml` upload (D-036) stays in own-bot mode only:** through the shared bot the email would pass through NFA's server.
- **Tests:** API `test/telegram.test.ts` (19), Teller `test/shared-bot.test.ts` (2).

## D-038 Teller for every merchant: each deploys their own, always on (2026-12-23)
- **Context:** Teller must be running when an alert lands. On a merchant's laptop that fails overnight; the owner asked for Teller to be available to every user.
- **Options:** (a) one Teller hosted by NFA for all merchants, fed by forwarded alerts; (b) each merchant deploys their own Teller to their own cloud account; (c) laptop only.
- **Choice: (b).** (a) would put every merchant's bank emails (names, amounts, balances) on NFA's server, which breaks the product's core promise and CLAUDE.md ("never send a real email to a remote proving service"), and would make one server a target for every merchant's inbox (T20). Funds were never the issue: the scoped key can't move them (T32).
- **How:** `apps/teller/Dockerfile` (same pinned toolchain as the API image), `render.yaml` (Render deploy button, Starter plan so it never sleeps), `apps/teller/railway.json`. The merchant dashboard's **Cloud (always on)** tab generates the scoped key in the browser (friendbot-funded), sets it on the merchant's ads with `set_teller_signer`, and fills in every variable. A cloud Teller links Telegram through `/telegram-link?token=TELLER_LINK_TOKEN`.
- **Also:** the onboarding wizard and the ad form now accept GTBank as well as TestBank (the bank of the merchant's own verified test alert), so a real GTBank merchant can onboard from the website and run a cloud Teller with `BANK=GTBANK`.
- **Trust that remains:** the merchant's own cloud provider runs the container that reads their alerts; running Teller on their own computer avoids even that.
- **Tests:** Teller `test/link-access.test.ts` (4); e2e `merchant.spec` sets a dashboard-made Teller key on a real testnet ad and checks it on-chain; the image built and booted locally (`/healthz`, link endpoint 404 without the token). Not tested: a full Render or Railway deploy (needs a merchant's own paid account).

## D-039 TestBank payments spend test naira; relayer fees follow the network (2026-12-23)
- **Problem 1:** pressing "Send ₦…" or "Pay with TestBank" signed an alert with nothing spent, so the demo payment looked like a mock.
- **Choice:** a TestBank account per browser (`apps/api/src/testbank-accounts.ts`). A faucet adds ₦200,000 of test naira per top-up, up to ₦1,000,000. A real transfer is debited only after TestBank has delivered the alert; a balance that can't cover it returns 402 and no alert is signed. Each account's transfers run one at a time, so two tabs can't spend the same naira twice. A forged alert moves no money, so it costs nothing.
- **Privacy:** the account is identified by a random 192-bit token kept in the browser. The API stores only its SHA-256. The account name is the buyer's verified (KYC) name when they have one, else "TESTBANK CUSTOMER".
- **Still generators:** /testbank and /verify keep signing alerts without a balance, because merchants use them to test their own Teller and the prover. The README says so.
- **Problem 2:** a production run showed a relayed transaction that never landed. It was sent at the minimum 100-stroop inclusion fee, and the relayer reported success after polling for 30 s.
- **Fix:** the relayer bids 1.5 × the network's p90 inclusion fee (bounded to 1,000–100,000 stroops), waits until the transaction succeeds, fails or expires (60 s bound), retries once on expiry, and reports a hash only once it has landed.

## D-040 A hosted cloud desk whose Teller is its own service (2026-12-23)
- **Why:** D-038 lets every merchant deploy their own always-on Teller, but no full cloud deploy had been tested, and the demo desk's Teller runs inside the API. The owner asked for a deployed test Teller if it makes the app stronger.
- **Choice:** a second demo merchant, the "NFA Cloud Desk" (ad 11 on escrow v0.4.2; ad 0 since escrow v0.6.0, D-042, and still ad 0 on v0.7.0; `scripts/cloud-desk.ts`), with its own testnet identity and scoped Teller key. Its Teller is a separate Railway service (`teller-cloud`), built from `apps/teller/Dockerfile` the way a merchant would build theirs. The API holds none of its keys.
- **How alerts reach it:** a cloud Teller reads IMAP, but TestBank alerts are in no mailbox. So Teller gained an HTTP inbox (`POST /inbox`, `GET /jobs?deal=`) behind the existing `TELLER_LINK_TOKEN`. The token only gets an email into the same deterministic pipeline: DKIM, registry, recipient binding and proof still decide everything, so a forged email posted there is rejected like any other (T3, T32). The API delivers TestBank payments on ad 11 there and reads job steps back.
- **Rejected:** hosting every merchant's Teller on NFA's server, because real bank emails would pass through it (CLAUDE.md: never send a real email to a remote prover).

## D-041 Platform orders are paid from TestBank balances and proven by a merchant's own cloud Teller (2026-12-23)
- **Why:** on /platforms, "Buyer pays" signed an alert without moving any test naira, so the main platform demo still looked like a mock (D-039 had fixed this only for deals and the Fund). And every platform order went to the demo desk, whose Teller runs inside the API, so the demo never showed a merchant's own Teller serving another company's platform.
- **Choice:** a genuine payment on /platforms is now a transfer from the visitor's TestBank account (the same ledger and per-account queue as deals and the Fund); a forged alert still moves nothing. Platforms can open orders for either merchant. The cloud desk's Teller (D-040) runs in any-platform mode (`ACCOUNT_LAST4=7788`) and proves its orders through `nfa-attest`; the API reads that merchant's public recipient commitment from its ad on-chain, and files the alert under an `order-<id>` tag in the Teller's HTTP inbox.
- **Kept:** the reuse demo runs on demo-desk orders only, because it re-proves the alert inside the API, which holds none of the cloud desk's salts.

## D-042 Opay debit alerts, and debit proofs from the payer's own bank (2026-12-24)
- **Gate 0 (Opay):** a real Opay "Transfer Successful" alert, checked locally (it stays in `~/nfa-private`). It is signed by Opay's own domain (`d=opay-nigeria.com`, `s=nc2048`, RSA-2048, no `l=`). A second signature from Opay's email provider (`env.etransmail.com`, a shared domain) is ignored (T27). `h=` covers From, To and Subject (each listed twice, so a second copy can't be added), but **not Date**. The Subject is the fixed encoded word for "Transfer Successful". The recipient's name, bank and full account number, the amount, Opay's transaction number and the transaction time are all in the signed HTML body.
- **Time without a signed Date header:** the circuit reads the signed body's "Transaction Date" row ("Dec 24th, 2026 10:15:00") as Lagos time (UTC+1; Nigeria has no daylight saving). It is covered by Opay's body hash, so T8 still rests on Opay's signature. CLAUDE.md asks for `date` in `h=`; this keeps that rule's purpose (a signed time) with a different signed field. Recorded here because it differs from the spec.
- **Circuit `opay_debit`** (1,044,240 gates, under 2^20 like `gtbank_credit`): the Account Number to Transaction Date rows are one fixed chain of Opay template bytes with four typed holes, and must end 4,300 to 5,400 bytes before the end of the body (only Opay's footer follows). A copy of the rows planted earlier in the email, where the only payer-influenced text (the recipient's name) sits, can't satisfy that: the window is shorter than the chain, and such a copy is outside the 8,192 body bytes the circuit sees. The Name row must sit 540 to 660 bytes before the Account row. Names longer than 37 characters wrap inside a quoted-printable line and aren't supported yet (fails closed).
- **The contract change:** a debit alert comes from the payer's bank, which is often not the recipient's (an Opay customer paying a GTBank account). Until now `verify_naira_payment` required the proof's bank to equal the deal's recipient bank, so every cross-bank "I've paid" claim was refused as `WrongBank`; TestBank, on both sides of every test, hid this. Now a debit proof may come from another bank, whose key is checked in the registry under that bank. Such a proof must show **both** the recipient's last 4 digits **and** their salted name: within all Nigerian banks an account ending in the same 4 digits is easy to find, so digits alone would let a payer prove a transfer to a friend (T31). Same-bank debits keep "either". Credits must still come from the recipient's own bank.
- **Release:** the escrow has no upgrade function, so this needs new contract deployments (release v6).
- **Tests:** circuit 4 (Noir: Opay date format); prover 14 (`test/opay.test.ts`: the LayoutPay fixture, Opay's rows under a test key, incl. T3 edits, planted rows, name rules, subject, unsigned To:, wrong key, block shift; plus the owner's real alert, local only); verifier 2 (budget 84.4M CPU, edited recipient rejected); escrow 4 (`t31_cross_bank_*`, `t6_cross_bank_*`).

## D-043 Every Teller auto-flags, and a held credit never blocks the flag (2026-12-25)

- **Reported (external review):** one naira payment could count twice. `nfa_escrow` and `nfa_attest` each keep amounts unique only within their own contract, so a platform order and an escrow deal on the same merchant can share ₦X. The payer pays once; the credit alert settles the order, and the payer's own debit alert from the same transfer (a different nullifier) moves the deal to PaidClaimed. If nobody flags, `finalize_default` pays the payer too.
- **What checking it found:**
  1. The scenario as reported was already covered in code: Teller holds a credit that matches both a deal and an order, and the auto-flag pass skipped a deal only when its credit had been *matched* (proving) or released, which a double-match hold never is.
  2. But a credit held for a sender-name mismatch (T19) records `matched` before the hold, so that deal was never auto-flagged.
  3. The larger gap: only the hosted demo desk (in the API) started auto-flag. The standalone Teller (`apps/teller`, which runs the NFA Cloud Desk, the GTBank test merchant and every merchant's own deploy) sent heartbeats, so the escrow counted it as live and started the payer's default timer, and never flagged. On those ads any unsettled debit claim, not just a double-counted one, could default.
- **Choice:**
  - The standalone Teller starts auto-flag next to its heartbeat (every 60 s), over this merchant's PaidClaimed deals on its own `AD_IDS`. It caches deals already in a final state, so a tick re-reads only open ones (the public RPC was overloaded on 2026-12-23).
  - A credit that ended in a hold no longer blocks the flag. A matched credit that is still being proven, or that failed to submit, still does: in those cases the payer did pay, and a default to them is right.
- **Not chosen:**
  - A shared amount index across `nfa_escrow` and `nfa_attest`: it needs a new release of both contracts after feature freeze.
  - Requiring the deal reference on cross-bank debit claims: Opay's debit alert has no narration row (Name, Bank, Account Number, Amount, Transaction No., Transaction Date), so there is nothing to bind. That stays a stated gap (T53).
- **Tests:** Teller `autoflag.test.ts` (+4, including the double-match alert run through the real pipeline, and the name-mismatch case that fails on the old rule) and `paid-claimed.test.ts` (3). Teller suite 81 passed + 5 skipped; API 82.

## D-044 Teller's chat answers with Groq instead of Claude (2026-12-26)

- **Owner's choice.** Free-form chat replies use Groq's API (`openai/gpt-oss-120b`, a production model) instead of the Claude API named in CLAUDE.md §3 and D-023. Groq has a free plan: its docs list 10 requests a minute and 100 a day for this model (read 2026-12-26), enough for one merchant's chat.
- **Nothing else changes (T21).** The model gets no tools, no signer and no email text, only the question and the snapshot of numbers and deal states. Its reply is returned as text and never parsed as a command. An error or a rate limit falls back to the fixed commands.
- One HTTPS call, so the Anthropic SDK is removed and no new dependency is added. Tested against a stand-in for Groq's API, and by hand against Groq itself with live testnet deals (2026-12-26). Run live on 2026-12-26 in a local Teller's own Telegram bot. `teller-cloud` holds the key too, but has no chat channel of its own.

## D-045 GTBank's line break may move inside the CREDIT sentence (2026-12-26)

- **Found on a real alert.** GTBank's quoted-printable encoder splits "We wish to inform you that a CREDIT transaction occurred on your account with us." across two lines. Three real alerts (up to 2026-12-22) broke it before "on", in lines of at most 74 characters; the ₦208 alert of 2026-12-26 broke it before "your", with 76. Everything else in the template was identical and the DKIM signature was valid, but the circuit compared the old position byte for byte, so Teller refused a genuine alert. It failed closed: no wrong release was possible.
- **Choice:** the prover says where the break is (`wrap_at`) and the circuit accepts exactly one break, anywhere inside that sentence. A soft break has no meaning in quoted-printable, so this can't change what the email says; every letter, "CREDIT" included, is still checked, and the text must still match the signed body hash.
- **Not chosen:** a list of the two positions seen so far (the next mailer change would break it again), or skipping line breaks in the whole body (more gates and a larger surface for no known need).
- **Release:** a new circuit id, `gtb_cred2`, through the 2-of-3 governance account and the timelock. No contract changed. `gtb_credit` stays registered: it is stricter, not unsafe.
- **Limit:** other template changes by GTBank still need a new circuit.
- **Tests:** circuit 5 (every position accepted; a changed letter, text in place of the break, a misreported position and one outside the sentence refused); prover 1 (positions 57, 60 and 30 through the whole circuit, a debit alert still refused), and the owner's real alerts in both forms, local only.

## D-046 Escrow v0.7.0: a grace for late alerts, terms fixed per deal, a fairer offset (2026-12-26)

- **Why now:** an outside review found that a buyer whose bank alert arrives after the 1-hour pay window could lose their naira (T54), and that the docs called the windows "bounded" when only minimums were enforced. The first plan was to list both as known limits; the owner chose to fix them, with three days left to test.
- **Grace (`refund_grace`):** `refund_expired` works only after `pay_by` plus the grace. Until then a credit proof still releases and a debit proof still claims. 1 hour on testnet; the contract accepts 10 minutes to 24 hours.
  - Cost: a taker who never pays can hold a seller's funds for up to 2 hours instead of 1.
  - Not chosen: a `cancel` call for payers, to free unpaid deals early. A scammer could talk a buyer who has already paid into cancelling.
  - Not chosen: paying a late proof out of the ad's free liquidity after a refund. The merchant may have withdrawn it, so it would promise something the contract can't keep.
- **Terms fixed per deal:** each deal stores its default window, auto-flag time, escalation time and refund time when it opens. A config change applies to new deals only.
- **Maximums:** default windows 7 days, escalation 14 days, pay window and grace 24 hours, `min_bond` no more than `max_deal`.
- **Offset:** the payer pays the unique offset, and on a 1 USDC deal ₦1–₦999 could be over half the price. It is now up to 2% of the deal, never a range under ₦99 (too few free amounts) or over ₦999. `nfa-attest` keeps ₦1–₦999: it isn't redeployed.
- **Release:** the escrow has no upgrade function, so this is a new escrow and arbitration (v0.7.0), like D-042. The verifier, registry, bank keys and circuits stay. Ads, deals and reputation on v0.6.0 stay there.

## D-047 Real bank accounts on /platforms: the visitor is the merchant (2026-12-26)

- **Need:** the platform demo only worked with TestBank. The owner asked for real money there too, for every bank.
- **Options:** (a) list the owner's GTBank account as a public merchant; (b) let each visitor be the merchant for their own account.
- **Choice:** (b). With (a), strangers would see a real name and account number and send money someone would have to refund. With (b), naira only moves between the visitor's own accounts, and NFA holds nothing.
- **Privacy:** the browser hashes the alert address with a random salt, proves the alert itself and sends only the hash, the last 4 digits and the proof. The bank, last 4 digits and amount are public on-chain, and the page says so.
- **Banks:** only banks with a registered credit circuit can open an order (GTBank; TestBank for the demo). The others open the alert check. Listing them as working would ask people to send money for an order that can't be proven.
- **Limits:** ₦100 to ₦10,000 plus the unique ₦1–₦999, open for 2 hours. A server restart loses nothing, because the order is read from the chain.

## D-048 Access and Zenith in beta: circuits now, keys only after a real alert (2026-12-27)

- **Need:** the owner wants people to be free to use other banks, and published samples suggest Access and Zenith put the type and amount in the Subject, which allows the fast header-only proof.
- **Choice:** build and register the circuits now, but register no key. The circuit says what an alert contains; only the registry says whose key signed it. Without a key, `nfa_escrow` and `nfa_attest` refuse the proof, so a wrong guess about the format can't cost anyone money.
- **Two circuits per bank,** for 1024- and 2048-bit keys: both banks publish both sizes, and we don't know which one signs alerts. The page reads the signer's key from the bank's DNS and picks the circuit by its size.
- **What the circuit checks:** the whole Subject, first byte to last (fixed bank text, the amount, fixed text), and the signed `To:` address. The Subject shows no account, reference or sender, so those outputs are 0. Amounts may be printed `50,013.00` or `50013.00`, because no sample above ₦999 exists for Zenith; a mix is refused.
- **No receipts for unregistered keys.** Any circuit accepts any signing key, so someone could sign an "Access Bank" alert with their own key. Until now such a proof could be stored as a receipt that named the bank and carried a warning. The API now refuses to store it, for every bank.
- **Not chosen:** listing the banks as supported (their proofs can't pay yet), or registering a likely key from DNS (a guess about whose signature counts is the one thing the registry must never hold).
- **Debit alerts** are left out: the samples don't show the recipient in the Subject (T31).
- **Tests:** circuit library 7, prover 30 (every bank and key size: edited digit, wrong key, debit alert, added text, `l=`, duplicate or unsigned headers, other signers), API 1, browser 2; `scripts/beta-banks.ts` checks all four circuits on the live contracts. Fixtures are signed with throwaway keys.

## D-049 Zenith is bound by account holder, not by inbox (2026-12-27)

- **Found on a real alert.** A Zenith credit alert for a transfer the owner made (checked locally) matched the inferred Subject exactly. But Zenith's `h=` leaves out `To:`, and the body shows the account as `123****789`. So neither binding we had works, and the header-only circuits from D-048 would have refused every real Zenith alert.
- **Choice:** a body proof that reads the account holder's name and the 6 visible digits from one fixed chain of bank text at the top of the signed body, and outputs their salted hash as `to_hash`. The recipient commits to the same hash when the order opens. The contracts compare that field exactly as they do an address hash, so **no contract changed**; the circuit is registered with binding `ToAddress`. The hash has its own domain tag, so it can never equal an address hash.
- **Why it's strong enough (T30):** a self-transfer would need another Zenith account with the same holder name and the same first 3 and last 3 digits. Digits alone would be too weak, so both are always required.
- **A sender can't fake it:** sender-written text appears only in the Description row, after the chain, and the chain must start in the first 2,048 bytes of the body.
- **Sender pinned:** `selector1` looks like a Microsoft 365 key, which can sign staff mail, so the circuit requires the mailbox `ebusinessgroup@`.
- **Key registered,** through the 2-of-3 governance account and the timelock: the alert's signature verifies with the key in Zenith's own DNS. The two guessed Zenith circuits are revoked.
- **Receipts** say that they can't show whose account was paid, because the proof hides it.
- **Limits:** one real alert checked. Names over 46 characters are refused (the mailer would wrap the line). Teller and ads don't support Zenith yet, because their setup commits to an inbox.
- **Tests:** circuit 5, prover 11 (other holder, digits or salt; a narration imitating the account block; edited name or amount; staff mailbox; debit; added text; `l=`; duplicate headers; other signers), browser 2.

## D-050 The platform demo shows the bank's email to the merchant (2026-12-28)

- **Problem:** on /platforms the buyer presses Send and the order turns paid. Nothing showed what the payment was judged on, so the owner, watching the demo, reasonably asked whether there was a loophole.
- **Checked on the live API:** paying without a TestBank account, with a made-up account, or with an empty one is refused, and so is a junk proof. The order stayed open each time. The gap was in what the page showed, not in the check.
- **Choice:** the order card now shows each email TestBank sent the merchant, forged ones included: subject, sender, recipient, source and download, with the signature checked in the visitor's browser. The page says why the buyer uploads nothing: a buyer can fake a receipt.
- **Privacy:** only TestBank emails to the two fictional merchants are returned. Orders to a visitor's own bank account never send an email to the API, so there is none to show.
- **Still true:** TestBank gives out free test naira and signs whatever the demo asks (T47). The demo proves the check, not that real money moved; the real transfers are in EVIDENCE.md.
- **Also fixed:** two visitors opening an order on the same fictional platform at the same moment collided on its Stellar key, and one got an error. The demo platforms' transactions now go through the API's per-account queue (`serial.ts`). Three orders opened at once: one of three succeeded before (two failed), three of three after.

## D-051 Why the full browser suite failed on 2026-12-28, and what changed

- **First guess, wrong:** the indexer had lost its records in a deploy. It hadn't: events and the cursor are in Postgres, and events from before the restart were still served. `/healthz` showed a count that restarted at 0 with the process. `indexed` is now the stored total, and `caughtUp` says whether anything is left to read.
- **Badge showed "Starter":** the demo desk staked exactly the 20 USDC the Verified tier needs, and each dispute locks 2 of it, so any dispute dropped the tier until the next 5-minute top-up. The desk now stakes 30.
- **A genuine alert was dropped:** the public RPC answered "preflight queue full; retry later" while Teller looked up the deal, and Teller gave up without telling the payer. Lookups now retry for up to 30 seconds, sends retry up to 5 times, and an alert that still can't be processed is reported as failed on the deal.
- **Buy flow:** a buyer's `take_ad` in the same ledger as another one fails safely on-chain. The test ignored that result; it now tries again, as a buyer would. The contract is unchanged.
- **Match fund:** its budget had run out (see PROGRESS.md, 2026-12-28).
- **The same busy RPC also stopped a pledge in the browser** (the one failure left in the 2026-12-28 rerun, 39 of 40). The server's answer wasn't in the logs; the pledge never reached the relayer, while the API's own calls were being refused in the same minutes. Reads, simulations and the relayer's preparation now retry through one SDK helper (`packages/sdk/src/busy.ts`). Sending a transaction and passkey prompts are never repeated by it. Checked in a browser with three faked refusals: the donation completed.

## D-052 The site opens the Telegram app and shows the link (2026-12-28)

- **Problem:** *Get Telegram updates* opened `t.me` in a new tab. Some networks block that site, so the tab stayed blank, and nothing on the site said whether a chat was linked.
- **Choice:** a window on the page opens the Telegram app directly (`tg://`), with a QR code for a phone and a `/start` message to paste as other ways in. It polls the one-time code and changes to *Telegram connected*, with Disconnect. The bot's first reply lists the wallet's open deals.
- **What the link proves:** that the chat opened the code made on that page. It does not prove wallet ownership, for the reasons in D-037: the messages carry only facts already public on-chain, and the bot can't move money. The server answers for a code, never for "who follows this address".
- **Tests:** 4 more API tests; `apps/web/e2e/telegram.spec.ts` (the bot is stubbed, since a real one needs a person to tap Start).
- **Lost update found on 2026-12-28:** in a live run the bot sent "released" for deal 114 but never "send exactly ₦…" when it opened. The event was indexed; the bot dropped the update after one failed lookup or send, without logging which. Both are now tried up to 4 times, and an update that is still lost is logged.

## D-053 An outside audit's findings, and what we did (2026-12-30)

An auditor reviewed the source and reported eight findings. We checked each one against the code; all eight had a real basis.

| Finding | What we found | Result |
|---|---|---|
| Pending proposals can't be stopped | True. A proposal could also switch a revoked circuit back on, or replace a newer one | `cancel_proposal` on the registry and verifier; a revocation, a newer activation or a change of admin voids older proposals. 9 tests |
| Teller can lose work | True for the watched folder and for any failed attempt. IMAP and Gmail did recover after a restart, by reading the last 1 to 2 days again | A queue on disk with retries (`apps/teller/src/spool.ts`). Checked by killing a running Teller with `kill -9`: the next run released the deal, once |
| Webhooks aren't durably at-least-once | True. They were sent after the cursor moved, and given up after three tries | An outbox in Postgres, filled before the cursor moves, retried for about 2 days until a 2xx (or 410) |
| The webhook address check has a gap | True. We also found one the audit missed: `[::ffff:127.0.0.1]` passed as public | The connection uses the address that was checked (`apps/api/src/webhook-send.ts`) |
| Name matching accepts a repeated token | True: "ALPHA ALPHA" matched "ALPHA BETA" | Fixed |
| An alert isn't a transaction | True, by design | Stated in the README's limits |
| Recipient uniqueness depends on a shared commitment | True, by design. One alert still pays one order | Stated in the README's limits |
| Gmail reads 25 messages | True | Reads every page, oldest first |

- **Not redeployed:** the contracts can't be upgraded in place, and the escrow, attest, match-fund and arbitration contracts name their verifier and registry for good. Shipping `cancel_proposal` means six new contracts and moving away from the ones that hold the real GTBank and Opay payments. On testnet the admin is ours and no proposal is pending, so the gap can't hurt anyone there. It ships with the next contract release, and is required before mainnet ([MAINNET.md](MAINNET.md)).
- **Consequence for the admin:** handing the contracts to a new admin voids anything still waiting, so pending changes are proposed again afterwards.
- **Privacy:** Teller now keeps an unfinished email on the merchant's machine (readable only by that user) and deletes it once it's settled. Only a hash is remembered, for a week. An alert that failed every retry stays in `failed/` until the merchant removes it.

## D-054 A second audit: claims, evidence and the website under failure (2026-12-30)

- **Contracts stay as they are.** The six live contracts hold the real-bank evidence. `cancel_proposal` stays source-only and is listed as such in `deployments/testnet.json`.
- **"Never twice" is kept, and now says what it covers:** the same signed alert, not the bank transfer behind it. "Nothing to trust" is gone from the website: people still trust the bank's email signature and our key registry.
- **The manifest named the deployer as `admin`.** It now has `deployer` and `governance` separately, and `verify-claims` compares `governance` with what the four governed contracts report.
- **`verify-claims` only checked that a cited transaction succeeded.** For the seven real-bank proofs it now decodes the call: contract, function, circuit, alert type, exact naira amount, USDC moved and fee (`deployments/real-bank-evidence.json`). It also compares the website's threat list with THREAT_MODEL.md; the site was four rows behind.
- **The 425 XLM fee:** storage rent, read from the ledger's metadata. D-035's explanation of why it fell the same evening was wrong and is corrected there.
- **A clean clone failed 10 prover tests** because the steps left out `nargo compile`. Added to the README and AGENTS.md, and checked from a fresh clone.
- **Cloud Teller's disk:** not added. It is a paid resource on the owner's account, so the need, cost and test are written down first (TELLER_CLOUD.md).
- **Website, found by testing it with Stellar unreachable:** pages said "No proof releases yet" when the read had failed. They now say the data couldn't be loaded, and keep saying it while they retry. One failed refresh could also blank a live deal page; it no longer does.
- **Website, found by an accessibility scan and by looking:** the header overflowed on tablets, text contrast was too low in places (mostly the light theme), code samples couldn't be scrolled by keyboard, a finished deal still said "Waiting for your transfer's alert", the banks page gave the wrong binding for Zenith, and a GTBank deal's receipt named the TestBank circuit. All fixed; the scan and the outage check are now browser tests.
- **Website, found by a build pointed at the wrong API:** one unusable reply crashed the whole stats page, because there was no error page. There is one now, with a retry button and a test.

## D-055 The hosted site takes only a real ID check (2026-12-30)

- **Decision (owner):** no typed names on the live site. With Didit set up, the API offers Didit alone and refuses `POST /kyc/mock`.
- **Names typed there earlier stop counting too.** Otherwise a made-up name would still pass as verified. They're ignored, not deleted.
- **The labelled mock stays for a local run without Didit keys.** Didit needs a person's ID, so nothing else can test the held payment end to end. That browser test now runs on a local stack, and a new one checks that the live API refuses a typed name.
- **Not changed:** TestBank and the two demo platforms are fictional and labelled so. Without them nobody could try the flow without a Nigerian bank account.
- **Found on the way:** the cloud desk's ad had run out of testnet USDC after a day of test runs, so one live test failed. `scripts/cloud-desk.ts` now refills it when it's low.

## D-056 The home page opens with a choice, and an outage never reads as a fake (2026-12-30)

- **Spot the fake** (replaced the same day, D-057). The home page asks the visitor to pick between two TestBank alerts that read the same. One was signed for ₦500 and then edited (`scripts/challenge-alerts.ts`). The browser checks both signatures and that decides the stamps; without the bank's key it says it couldn't check. It claims nothing about Stellar at that step.
- **All five real transfers are on the home page,** read from the same file `verify-claims` checks against the ledger.
- **"Three steps. Zero trust." is gone.** D-054 missed it. People trust the bank's signature and our key registry.
- **The home page flooded Stellar's public server:** over 2,000 requests in 40 seconds to show one number, which never loaded. It asked for the last 200 deals at once, was refused as busy, and retried. The number now comes from the merchants' totals, lists are read eight at a time (in the SDK, so the API and Teller too), and finished deals are read once. A test caps it. The API's `/stats/origin` had the same fault and now serves its last figures while it counts again.
- **A busy Stellar read as a rejected proof.** Found when a live test failed: publishing a genuine receipt answered "Stellar's verifier rejected this proof", because the server's queue was full. A failed registry read likewise became "key not registered". `checkReceipt` now retries, and throws `ReceiptUncheckedError` if there's still no answer. Only the contract's own refusal is a rejection.

## D-057 The home page speaks to a global audience (2026-12-30)

- **Why.** The owner judged the first version too local: it opened with a naira text message, though the method works for any bank that signs its email. It now opens with "Make bank transfers provable", and presents naira as the first market. The page still says which banks work today, and that adding one takes a checked template and a registered key.
- **An alert you can edit.** It replaces Spot the fake. After every edit the browser checks TestBank's signature with the same code `/verify` uses. Typing the signed amount back makes it valid again, so the result comes from the check. Without the bank's key it says it couldn't check.
- **Seals.** Each proof has an engraved seal, like a banknote's, drawn from its transaction hash or the bank's signature (`apps/web/src/lib/seal.ts`). It's an identity mark, not a security check.
- **Less text.** Eleven sections became nine, and claims that repeated each other are gone. One old line said contracts accept transfers "without trusting anyone", which D-054 had missed: people trust the bank's signature and our key registry.
- **Phones.** Checked at eleven screen sizes, from 320 to 2,560 px. The phone test now also runs at 320 px and catches boxes cut off at the edge, which page width alone doesn't show. It found a header 16 px too wide on the smallest phones.

## D-058 English only, and the seal as the logo (2026-12-30)

- **Pidgin is gone (owner's decision).** It covered only part of the site, and the site now speaks to a global audience (D-057). This overrides item 6 of section 4.10 in CLAUDE.md. The dictionary, the language button and their test were removed, and the English text is back in the pages.
- **The logo is the home page's seal,** cut down to one ring of petals so it stays sharp at 28 px, with simpler cuts for the browser tab. `rosette` in `apps/web/src/lib/seal.ts` draws it, and the app icons use the same path.
- **Two layout bugs that only GitHub's fonts showed.** The live suite found the header 11 px too wide on a 1,024 px screen, and a code tab 9 px over the edge on a 320 px phone. Removing the language button fixed the first; a shorter label fixed the second.

## D-059 The problem comes back to the home page, and scrolling tells part of it (2026-12-30)

- **Why.** A review of the new page found it explained the method without showing why it matters. "You've just received 500,000. Or have you?" now sits above the headline, and a short section lists what traders accept as proof today.
- **Every attack has a name again.** Choosing a square shows the attack and what stops it. Names used to appear only when a mouse hovered, so phones never showed them.
- **Phones.** The whole alert, including the signature result, fits the first screen of a 390 × 844 phone.
- **Motion follows the scroll.** The seal turns and opens, each weak proof is struck out as it passes, and each bank seal rolls. With reduced motion switched on, everything is shown still.
