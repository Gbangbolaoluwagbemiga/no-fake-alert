# Pinned versions

Every version here was checked against a source, not guessed. When you change one, update this file in the same commit.

## Network

| Item | Version | Source |
|---|---|---|
| Stellar testnet | Protocol 30 "Bell" (since 2026-11-03) | https://developers.stellar.org/docs/networks/software-versions |
| Stellar mainnet | Protocol 30 (since 2026-11-23); we only deploy to testnet | same |

## Contracts

| Tool | Version | Source / why |
|---|---|---|
| Rust | **1.97.1, pinned for release builds** (local and `release-contracts.yml`); MSRV 1.92 (verifier crate) | verifier crate `rust-version`. The pin makes the wasm reproducible: a local rebuild of v0.4.2 matches the CI hashes (`scripts/verify-wasm.sh`) |
| Wasm target | `wasm32v1-none` | Stellar docs |
| soroban-sdk | 30.0.0 | software-versions page |
| stellar-cli | 30.0.1 | software-versions page; also the verifier's CI version |
| ultrahonk_soroban_verifier | git `NethermindEth/rs-soroban-ultrahonk` @ `1b40928` (`develop`, 2026-12-16) | first revision with the zero-knowledge `UltraKeccakZKFlavor` (PRs #118–#121, merged 2026-12-14/15) and `Flavour::{Zk, NonZk}` chosen per key. **The ZK code postdates the OpenZeppelin audit (commit `661db07`) and is unaudited.** Before D-028 we pinned `84a8ced` (v0.1.1 + SDK 30), non-ZK only |

## Circuits

| Tool | Version | Source / why |
|---|---|---|
| nargo | 1.0.0 | the verifier's `develop` toolchain for the ZK flavour; SHA-256 per platform in `scripts/install-noir-toolchain.sh` |
| bb (Barretenberg) | 6.1.0, `-t evm` (UltraHonk, Keccak transcript, **zero-knowledge**) | `-t evm-no-zk` would produce the old non-hiding flavour; see D-028 |
| noir_rsa | zkpassport/noir_rsa v0.12.1, vendored | the newest release that compiles on nargo 1.0.0; its pinned dependency set is used below unchanged (`circuits/vendor/README.md`) |
| noir-bignum | zkpassport/noir-bignum v0.11.0-1, vendored | Barrett parameter `floor(2^(2·bits+6)/n)` (`packages/prover/src/limbs.ts`) |
| sha256 | noir-lang/sha256 v0.3.0, vendored | `sha256_var` takes a `u32` length |
| sha512, sha1 | zkpassport/sha512 v0.2.0, zac-williamson/sha1 v0.11, vendored | noir_rsa dependencies |
| poseidon | noir-lang/poseidon v0.3.0, vendored | |

## TypeScript

| Package | Version | Why |
|---|---|---|
| Node | ≥ 22 (25.6 locally) | |
| pnpm | 10.29.3 | `packageManager` field |
| @aztec-foundation/bb.js | 6.1.0 | must equal the `bb` CLI version so browser proofs match the on-chain VK. 6.1.0 is published only under this scope (the AztecProtocol v6.1.0 source names it); `@aztec/bb.js` ends at 5.3.0 stable and 6.0.0 nightlies (checked with `npm view`, 2026-12-17) |
| @noir-lang/noir_js | 1.0.0 | must equal nargo |
| mailauth | 8.x | independent DKIM signing/verification for TESTBANK and as a test oracle |
| @stellar/stellar-sdk | 17.x | |
| viem | 2.58.14 (scripts only) | the EVM side of `scripts/cctp-deposit.ts` (approve + `depositForBurnWithHook` on Ethereum/Base Sepolia) |
| Circle CCTP V2 (testnet) | Stellar domain 27; CctpForwarder `CA66Q2WF…4VSZ`; EVM TokenMessengerV2 `0x8FE6B999…2DAA`; Iris sandbox | Circle's developer docs for CCTP on Stellar, constants in `packages/sdk/src/cctp.ts` |
| Circle EURC (testnet) | SAC `CCUUDM43…MCGZ`, issuer `GB3Q6QDZ…NM2ZTVO` (home domain circle.com) | `stellar.toml` of circle.com; no testnet DEX liquidity (D-029) |
| GitHub Actions for releases | `actions/attest-build-provenance@v2`, stellar-cli 30.0.1 | `.github/workflows/release-contracts.yml`; attestations need a public repo (public since 2026-12-17; v0.4.2 attested by a `workflow_dispatch` re-run) |

## Install

```sh
brew install stellar-cli            # or: cargo install --locked stellar-cli@30.0.1
rustup target add wasm32v1-none
./scripts/install-noir-toolchain.sh # nargo 1.0.0 + bb 6.1.0, SHA-256 checked
```

## Web, API and agents

| Package | Version | Why |
|---|---|---|
| next | 16.5.2 | web app (Turbopack, React Compiler) |
| react | 19.3.1 | |
| tailwindcss | 4.3 | with shadcn 4.24.1 (radix-nova) components |
| motion | 15.0.3 | animations |
| @stellar/stellar-sdk | 17.5.0 | same copy as smart-account-kit (its README requires ^17.4) |
| smart-account-kit | 0.11.1 | passkey smart accounts; stellar-accounts v0.8.0 account WASM `c514d35e…` |
| hono | 5.0.3 | API server |
| @playwright/test | 1.66.0 | browser e2e, including WebAuthn virtual authenticators |
