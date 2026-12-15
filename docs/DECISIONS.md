# Decisions

Every non-obvious choice, with the date, the options considered and why. Newest last.

## D-001 Proof system: Noir + UltraHonk via Nethermind's Soroban verifier (2026-12-14)
- **Options:** (a) Noir/UltraHonk with `rs-soroban-ultrahonk`; (b) RISC Zero (Groth16-wrapped) with Stellar's RISC Zero verifier; (c) Circom + Groth16 on the BN254 host functions.
- **Chosen:** (a). It's audited (OpenZeppelin, 2026-09), already on soroban-sdk 30, and measured before the window: a header-only RSA-2048 DKIM proof costs ~60M CPU instructions to verify (~15% of the per-tx limit). (b) and (c) stay documented fallbacks; the escrow only talks to `nfa-verifier`, so switching wouldn't touch it.
- **Known limitation:** the verifier only supports the **non-ZK** UltraKeccak flavour, so proofs are not formally witness-hiding. The email never leaves the prover's device, but the README must not claim zero-knowledge privacy until the ZK flavour lands upstream (rs-soroban-ultrahonk PRs #118-#121). Mitigation: header-only templates keep the witness to a few signed headers.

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
