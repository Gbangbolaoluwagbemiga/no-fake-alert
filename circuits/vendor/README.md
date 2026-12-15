# Vendored Noir dependencies

These libraries are third-party code (all Apache-2.0; each folder keeps its upstream `LICENSE`). We vendor them because
the on-chain verifier only accepts proofs from **nargo 1.0.0-beta.9 + bb 0.87.0**, and no published combination of
these libraries compiles on beta.9 unmodified. Vendoring also makes circuit builds reproducible: nothing is fetched
from git at build time, so a verification key can't change because an upstream tag moved.

| Folder | Upstream | Version |
|---|---|---|
| `noir_rsa` | https://github.com/zkpassport/noir_rsa | v0.9.1 |
| `bignum` | https://github.com/noir-lang/noir-bignum | v0.8.0 |
| `sha256` | https://github.com/noir-lang/sha256 | v0.2.1 |
| `poseidon` | https://github.com/noir-lang/poseidon | v0.1.1 |
| `sha512` | https://github.com/zkpassport/sha512 | v0.1.0 |
| `sha1` | https://github.com/zac-williamson/sha1 | v0.11 |

This is the dependency set of zkemail.nr's beta-11 port (branch `zkfriendly/sol-230-make-zkemailnr-work-with-beta-11`).
We don't vendor zkemail.nr itself: our `circuits/lib` does its own header parsing so that it can include the fixes
from zkemail.nr's unmerged security PRs (#71–#85). See `docs/research/2026-12-11-verifier-spike.md`.

## Every change we made

1. **Git dependencies → path dependencies** in `noir_rsa/Nargo.toml` and `bignum/Nargo.toml`.
2. **Shift amounts are `u8`** (nargo beta.9 requires the right-hand side of `<<`/`>>` to fit in a `u8`; beta.11 relaxed this):
   - `bignum/src/fns/unconstrained_helpers.nr`: `limb_shift` and `uint_index` are computed `as u8` instead of
     `as u128`. Their values are `shift % 120` and `bit % 120`, so they're always < 120, and `remainder_shift = 120 -
     limb_shift` is ≤ 120. Same values, narrower type. These helpers are `unconstrained` (witness generation only).
   - `sha256/src/sha256.nr`, `lshift8`/`rshift8`: `item << (8 * shifts)` → `item << ((8 * shifts) as u8)`, inside a
     branch where `shifts < 4`, so the value is ≤ 24.
3. **Removed non-source files**: upstream CI scripts, release configs, Rust test harnesses and signature generators.
   No `.nr` source was deleted. `sha256` has no LICENSE file upstream; we copied the Apache-2.0 text that its GitHub
   repository declares.

## Check

`cd circuits/vendor/noir_rsa && nargo test` → 17 tests pass on nargo 1.0.0-beta.9 (2026-12-14).
