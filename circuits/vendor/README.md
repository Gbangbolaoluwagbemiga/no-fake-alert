# Vendored Noir dependencies

These libraries are third-party code, all Apache-2.0; each folder keeps the upstream `LICENSE`. The one exception is `sha256`: its v0.3.0 tag ships without a LICENSE file, though the repository is Apache-2.0, so the folder carries the Apache-2.0 text from our earlier copy.

We vendor them for two reasons:
- **Reproducible builds.** Nothing is fetched from git at build time, so a verification key can't change because an upstream tag moved.
- **Path dependencies.** Every git dependency is rewritten as a path to its sibling folder.

The set is the one **zkpassport/noir_rsa v0.12.1** pins, for **nargo 1.0.0** (D-028):

| Folder | Upstream | Version |
|---|---|---|
| `noir_rsa` | https://github.com/zkpassport/noir_rsa | v0.12.1 |
| `bignum` | https://github.com/zkpassport/noir-bignum | v0.11.0-1 |
| `sha256` | https://github.com/noir-lang/sha256 | v0.3.0 |
| `sha512` | https://github.com/zkpassport/sha512 | v0.2.0 |
| `sha1` | https://github.com/zac-williamson/sha1 | v0.11 |
| `poseidon` | https://github.com/noir-lang/poseidon | v0.3.0 (the version `bignum` pins) |

We don't vendor zkemail.nr itself: `circuits/lib` does its own header parsing, so it can include the fixes from zkemail.nr's unmerged security PRs (#71–#85). See `docs/research/2026-12-11-verifier-spike.md`.

## Every change we made

1. **Git dependencies → path dependencies** in `noir_rsa/Nargo.toml` and `bignum/Nargo.toml`. No source file is modified.
2. **Kept only** `Nargo.toml`, `src/`, `README.md`, `LICENSE` and `CHANGELOG.md`. Upstream CI, release configs, oracle servers and signature generators are removed.

## Something to know when upgrading

bignum v0.11 uses `BARRETT_REDUCTION_OVERFLOW_BITS = 6`, so the prover computes `redc = floor(2^(2·bits + 6) / n)` (`packages/prover/src/limbs.ts`). Earlier versions used 4. A wrong `redc` makes witness generation fail; it can't make a bad signature pass. `key_hash` covers `redc`, so changing this changes every registered key hash.
