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
| Rust | stable (1.97.1 locally); MSRV 1.92 (verifier crate) | verifier crate `rust-version` |
| Wasm target | `wasm32v1-none` | Stellar docs |
| soroban-sdk | 30.0.0 | software-versions page |
| stellar-cli | 30.0.1 | software-versions page; also the verifier's CI version |
| ultrahonk_soroban_verifier | git `NethermindEth/rs-soroban-ultrahonk` @ `84a8ced` (= tag `ultrahonk_soroban_verifier-v0.1.1` + only the SDK 30 bump, PR #113) | crates.io 0.1.1 still requires soroban-sdk ^28; `84a8ced` is one commit ahead of the tag, touching only manifests/CI/docs |

## Circuits

| Tool | Version | Source / why |
|---|---|---|
| nargo | 1.0.0-beta.9 | verifier repo `noir-toolchain` file (with SHA-256 per platform) |
| bb (Barretenberg) | 0.87.0, `--scheme ultra_honk --oracle_hash keccak`, **no `--zk`** | same; the verifier implements the non-ZK `UltraKeccakFlavor` only |
| noir_rsa | zkpassport/noir_rsa v0.9.1, vendored | the combination zkemail.nr's beta-11 port uses; compiles on beta.9 with the patches in `circuits/vendor/README.md` |
| noir-bignum | v0.8.0, vendored + patched (u8 shift amounts) | see `circuits/vendor/README.md` |
| sha256 | noir-lang/sha256 v0.2.1, vendored + patched (u8 shift amounts) | same |
| poseidon | noir-lang/poseidon v0.1.1, vendored | same |

## TypeScript

| Package | Version | Why |
|---|---|---|
| Node | ≥ 22 (25.6 locally) | |
| pnpm | 10.29.3 | `packageManager` field |
| @aztec/bb.js | 0.87.0 | must equal the `bb` CLI version so browser proofs match the on-chain VK |
| @noir-lang/noir_js | 1.0.0-beta.9 | must equal nargo |
| mailauth | 8.x | independent DKIM signing/verification for TESTBANK and as a test oracle |
| @stellar/stellar-sdk | 17.x | |

## Install

```sh
brew install stellar-cli            # or: cargo install --locked stellar-cli@30.0.1
rustup target add wasm32v1-none
./scripts/install-noir-toolchain.sh # nargo 1.0.0-beta.9 + bb 0.87.0, SHA-256 checked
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
