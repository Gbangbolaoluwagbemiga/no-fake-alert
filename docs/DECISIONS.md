# Decisions

Every non-obvious choice, with the date, the options considered and why. Newest last.

## D-001 Proof system: Noir + UltraHonk via Nethermind's Soroban verifier (2026-12-14)
- **Options:** (a) Noir/UltraHonk with `rs-soroban-ultrahonk`; (b) RISC Zero (Groth16-wrapped) with Stellar's RISC Zero verifier; (c) Circom + Groth16 on the BN254 host functions.
- **Chosen:** (a). It's audited (OpenZeppelin, 2026-09), already on soroban-sdk 30, and measured before the window: a header-only RSA-2048 DKIM proof costs ~60M CPU instructions to verify (~15% of the per-tx limit). (b) and (c) stay documented fallbacks; the escrow only talks to `nfa-verifier`, so switching wouldn't touch it.
- **Known limitation:** the verifier only supports the **non-ZK** UltraKeccak flavour, so proofs are not formally witness-hiding. The email never leaves the prover's device, but the README must not claim zero-knowledge privacy until the ZK flavour lands upstream (rs-soroban-ultrahonk PRs #118-#121). Mitigation: header-only templates keep the witness to a few signed headers.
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
- **Fix:** the verifier and registry are fixed at deployment; arbitration can be set once (it starts unset because the escrow and arbitration contracts are deployed against each other). `ConfigLocked` (#36) otherwise. Windows, bonds and fees are bounded (`BadConfig`, #37) so a config change can't make defaults instant or bonds confiscatory. The constructor applies the same bounds. Tests: `admin_cannot_swap_the_verifier_registry_or_arbitration`, `config_bounds_keep_windows_and_bonds_sane`.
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
- **i18n:** a small in-house dictionary (`apps/web/src/lib/i18n.tsx`) rather than a framework.
  - **Covered:** the header, landing hero, market, buy/sell dialogs and the deal page's pay panel, which is the path a first-time buyer walks. Other screens fall back to English per string, never to a raw key.
  - **Persistence:** the choice is stored on the device. The server always renders English, and the saved choice applies after hydration (`useSyncExternalStore`), so there is no mismatch.
  - **Review needed:** the Pidgin strings were written for the app and **need review by a native speaker (the owner)** before anyone calls them final.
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
