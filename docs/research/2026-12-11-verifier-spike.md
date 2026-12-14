# Pre-hackathon research: Noir DKIM proofs on Soroban (2026-12-11)

Done before the build window (allowed by CLAUDE.md §0.1: toolchain + research). **No NFA source code was written.**
All experiments ran in a throwaway scratch folder against third-party code (zkemail.nr examples and Nethermind's
verifier tests). Nothing here is part of the submission; Gate 1 must be redone in-window, on testnet, with our own code.

## TL;DR

| Question | Answer | Confidence |
|---|---|---|
| Is there a Noir verifier for Soroban? | Yes: **NethermindEth/rs-soroban-ultrahonk**, crate `ultrahonk_soroban_verifier` 0.1.1. `main` moved to soroban-sdk **30.0.0** / stellar-cli **30.0.1** on 2026-12-09 (PR #113). OpenZeppelin audit (report 2026-09-18, 5 Low, 0 Crit/High/Med). | High (read the repo) |
| Required toolchain | **nargo 1.0.0-beta.9**, **bb 0.87.0**, `--oracle_hash keccak`, **no `--zk`**. Pinned with SHA-256 in the repo's `noir-toolchain` file. | High |
| Does zkemail.nr build on that toolchain? | **Not out of the box.** v2.0.0 targets nargo beta.5 (81 errors on beta.9). Fixable, see below. | High (measured) |
| Circuit size, header-only RSA-2048 DKIM, 1024-byte header | **127,807 gates** (< 2^17) | High (measured) |
| Same with a 740-byte body hashed in-circuit | 183,642 gates | High (measured) |
| Native proving time (M-series Mac, bb 0.87.0) | **4.5 s / 421 MB** header-only; 8.3 s / 783 MB with body | High (measured, 1 run each) |
| Proof / VK size | 14,592 B / 1,760 B (exactly what the verifier expects) | High |
| On-chain verify cost (Soroban test env, `verify_proof`) | **~60.0M CPU instructions, ~2.47 MB memory** (header-only); 61.2M / 2.53 MB with body. Baseline trivial circuit: 53.9M | High for the test env; **must re-measure on testnet** |
| Did a real DKIM proof verify in the Soroban verifier? | **Yes.** zkemail.nr's real RSA-2048 test email → `bb prove` → Nethermind contract `verify_proof` passes; mutated proof fails. | High (measured) |
| Are the proofs zero-knowledge (hiding)? | **No.** See risk R1. | High (crate README states it) |

**Implication for Gate 1:** the "doesn't fit the budget" scenario in CLAUDE.md §6 looks unlikely. Verification is about
15% of the 400M per-tx CPU limit (limit value to be re-checked for P30), leaving room for escrow logic in the same tx.
The RISC Zero fallback is very likely not needed for budget reasons (but see R1).

## Versions confirmed today

| Tool | Version | Source |
|---|---|---|
| Stellar network | Protocol 30 "Bell" on testnet (2026-11-03) and mainnet (2026-11-23) | https://developers.stellar.org/docs/networks/software-versions |
| soroban-sdk | 30.0.0 | same page; verifier `Cargo.toml` on `main` |
| stellar-cli | 30.0.1 (installed via Homebrew today, was 25.2.0) | same page; verifier README |
| nargo | 1.0.0-beta.9 (installed to `~/.nargo/bin`, SHA-256 checked) | verifier `noir-toolchain` file |
| bb | 0.87.0 (installed to `~/.bb/bin`, SHA-256 checked) | verifier `noir-toolchain` file |
| Rust | 1.97.1, `wasm32v1-none` installed (verifier MSRV 1.92) | local |
| zkemail.nr | v2.0.0 (2026-03-03); needs porting, see below | https://github.com/zkemail/zkemail.nr |
| Browser prover (to verify in-window) | `@aztec/bb.js` 0.87.0 + `@noir-lang/noir_js` 1.0.0-beta.9, matching the pins | inferred, **not yet tested** |

Copy these into `docs/VERSIONS.md` at scaffold time (Dec 14).

## How the verifier is used

- It is a **library** (`UltraHonkVerifier::new(env, vk)?.verify(proof, public_inputs)`) plus an example wrapper contract
  whose VK is fixed in `__constructor` and is immutable. No access control, no replay protection.
- Public inputs: big-endian 32-byte field elements, concatenated in circuit order; the count is checked against the VK.
- The crate README says: fix the VK in the integration (never take it from the caller), and **don't key nullifiers on
  proof bytes** (padding is malleable). Our design already uses Poseidon(DKIM signature) as the nullifier (§4.1 #8). Good.
- Integration choice for `nfa-verifier` (decide in-window, record in DECISIONS.md):
  (a) embed the library and store `circuit_id → VK` behind the timelock, or
  (b) deploy one wrapper contract per circuit and route by `circuit_id`.
  (a) is one contract and cheaper; (b) reuses the audited wrapper unchanged. Leaning to (a), with VK bytes and their hash
  shown on the `/banks` page.

## Porting zkemail.nr to nargo beta.9 (measured)

1. zkemail.nr `main`/v2.0.0 on beta.9: **81 errors** (u8/Field array indexing, private struct fields, `poseidon2`
   moved out of std, `u128 as bool` casts), in zkemail.nr and its deps (bignum v0.6.0, base64 v0.4.0, nodash v0.40.2).
2. The upstream branch `zkfriendly/sol-230-make-zkemailnr-work-with-beta-11` (2025-10-01) uses newer deps
   (bignum v0.8.0, zkpassport/noir_rsa v0.9.1, base64 v0.4.2, nodash v0.42.0, sha256 v0.2.1, poseidon v0.1.1).
   On beta.9 it gives **12 errors**, all "shift amount must be u8": 10 in `noir-bignum v0.8.0
   src/fns/unconstrained_helpers.nr` (`__shr`, `__shl`, `__get_bit`), 2 in `sha256 v0.2.1 src/sha256.nr`
   (`lshift8`/`rshift8`).
3. Fix: declare the shift amount as `u8` where it's defined (`limb_shift`, `uint_index`) and cast `(8 * shifts) as u8` in
   sha256. Values are always ≤ 120, so semantics are unchanged; the bignum helpers are unconstrained anyway.
   Result: **0 errors, 45/45 zkemail.nr library tests pass** on beta.9.
4. **Caveat:** that branch predates v1.4.0 and v2.0.0, so it **lacks the v2.0.0 soundness fix** (redc binding,
   "Veridise vulnerability reintroduced in PR #52") and the v1.4.0 underscore fix. In-window plan: start from v2.0.0
   and apply the beta-11 branch's dependency set plus the u8 patch. Vendor the patched deps under `circuits/vendor/` with
   a README crediting upstream and listing every change. Never patch `~/nargo` globally.

## Risks and open questions (owner should read R1)

**R1: proofs are not zero-knowledge.** The verifier implements Barretenberg's non-ZK `UltraKeccakFlavor`. The crate
README says it gives "no witness-hiding guarantee … do not treat a private circuit input as secret merely because it
is not a public input." For NFA that means:
- The **email still never leaves the device** (proving is local), so no server ever sees it. That claim stays true.
- But the proof bytes posted on-chain are **not guaranteed to hide** the private inputs (signed headers, salt, signature).
  In practice the leakage is partial (polynomial commitments and evaluations, not the raw bytes), but it isn't zero,
  and the salted `to_hash` loses its formal protection.
- **Mitigation:** keep the witness minimal (header-only templates, no body where possible); never claim "zero-knowledge
  privacy" in the README or pitch until the ZK flavour lands. Say "proof of payment; the email stays on your device;
  current verifier is non-hiding (upstream limitation, tracked)".
- **Upstream status:** ZK support is in progress for **bb 6.1** (rs-soroban-ultrahonk PRs #118–#121, open as of today).
  Adopting it means moving nargo/bb pins mid-hackathon. Design `nfa-verifier` so that switching is a new circuit_id + VK
  through the timelock, with no escrow change.
- Alternative with hiding today: RISC Zero Groth16 (Groth16 is zero-knowledge) or Circom Groth16 on the BN254 host
  functions. Both are slower and much more work. Owner decision; recommendation below.

**R2: unmerged zkemail.nr security fixes.** A Nov 2026 PR stack (#71–#85) fixes header-parsing soundness bugs: CRLF
inside constrained header fields (#72), body hash taken from a non-verified DKIM-Signature `bh=` (#73), field names cut
at a fold (#77), redc top limb (#78), mailbox pinning in address fields (#74, open), partial-SHA length bounds (#76, open).
Several were **closed without merging**. These map straight onto our threat model (T3–T6, T30). In-window: review each
PR and implement the equivalent checks in `circuits/lib`, with a negative test per issue, credited in `docs/THREAT_MODEL.md`.

**R3: browser proving untested.** 127k gates should be fine in bb.js (wasm), but memory and time on a low-end Android
phone are unknown. Measure on Dec 15–16. Teller (native, 4.5 s) is unaffected.

**R4: testnet numbers.** The 60M figure is from the SDK test env. Re-measure with a real testnet transaction
(fee, CPU, memory, tx size: proof 14.6 KB + public inputs must fit the tx size limit) on day 1.

**R5: more public inputs.** Our circuits output ~13 public values (§4.1 table) instead of 2. The verifier cost grows
slightly per public input. Re-measure; consider packing several small outputs into one field.

## Recommendation

Stay on **Noir + rs-soroban-ultrahonk (bb 0.87.0, non-ZK)** for the hackathon. It's audited, already on SDK 30, and
measured to fit easily. Be explicit about R1 in the README. Build `nfa-verifier` so the ZK flavour (or another proof
system) can be swapped in by registering a new circuit. Keep RISC Zero as a documented fallback, not the plan.

## Gate 1 day-1 checklist (Dec 14 17:00 onward)

1. Scaffold the repo; copy versions into `docs/VERSIONS.md`; vendor zkemail.nr v2.0.0 + ported deps + u8 patch.
2. TESTBANK signer (RSA-2048, `alerts.testbank.nfa`); our own header-only `testbank_credit` circuit with public outputs.
3. `nfa-verifier` with the embedded library; unit test with a real TESTBANK proof; budget test → `docs/BENCHMARKS.md`.
4. Deploy to testnet with `nfa-deployer`; verify one proof on testnet; record the tx hash in `docs/EVIDENCE.md`.
5. Real GTBank alert proof (owner runs locally), once Gate 0 confirms DKIM details.

## Sources

- https://github.com/NethermindEth/rs-soroban-ultrahonk (README, `noir-toolchain`, crate README, PRs #113, #118–#121)
- https://github.com/stellar/stellar-dev-skill/blob/main/skills/zk-proofs/SKILL.md and PR #160
- https://developers.stellar.org/docs/networks/software-versions
- https://github.com/zkemail/zkemail.nr (v2.0.0 CHANGELOG, branch `zkfriendly/sol-230-…-beta-11`, PRs #71–#85)
- https://lumenloop.com/news/making-noir-verification-cheaper-stellar (Nethermind's earlier ~80M-instruction figure)
- https://stellar.org/blog/developers/risc-zero-verifier (RISC Zero fallback background)
