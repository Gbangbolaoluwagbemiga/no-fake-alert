# Mainnet readiness

No Fake Alert runs on Stellar **testnet** today. This is what changes before real money, and why.

## 1. Admin and governance

| Today (testnet) | Mainnet |
|---|---|
| One deployer key (`nfa-deployer`) is admin of the registry, verifier, escrow and arbitration | A multisig admin per contract: a Stellar account with signer weights (e.g. 3-of-5 across separate people and devices) or a smart-account policy. `transfer_admin` (registry, verifier, arbitration) and the escrow's `set_config` admin field hand control over |
| Registry and verifier timelocks: 300 s | 48 h (constructor argument `timelock_secs`), so every new bank key or circuit is visible on `/banks` two days before it can be used |
| Windows shortened for demos (D-020) | `window_teller` 2 h, `window_classic` 4 h, `auto_flag_after` 30 min, `escalate_after` 24 h |

What the admin **cannot** do, by construction (tests in `contracts/nfa-escrow/src/test.rs`):
- swap the escrow's verifier or registry, or replace an arbitration contract once set (`ConfigLocked`);
- set windows, bonds or fees outside safe bounds (`BadConfig`);
- withdraw or move any user's liquidity, bond or deal funds. There is no such function.

What the admin **can** do, and how it's contained:
- propose bank keys and circuits: timelocked, evented and shown in the public changelog;
- revoke a key or circuit immediately (emergency response if a bank's DKIM key leaks);
- add or remove arbiters, and allow contracts to consume nullifiers (`set_consumer`).

## 2. Registry operations

- Bank DKIM keys are public DNS records. Before proposing one, fetch it from DNS from at least
  two networks, check `d=` is the bank's own domain (never a shared provider, T27), and record
  the evidence in `docs/BANKS.md`.
- Watch each bank's selector for rotation; propose the new key with a `valid_from` before the old
  one's `valid_until`, so alerts in flight keep verifying (T12).
- Monitor `KeyProposed` events: anyone can, since the changelog is public.

## 3. Arbiters

- Recruit arbiters with payments-dispute experience in Lagos (the owner's ambassador and meetup
  network), with written conduct rules and conflict-of-interest declarations.
- Arbiters are paid from the losing side's bond (`arbiter_fee_bps`), never from the escrow.
- Missed deadlines reassign the dispute (T18); track each arbiter's ruling times and reversals.
- The session-ID check (T15) means an arbiter can ask both banks to trace a transfer. Agree a
  process with at least one bank before launch.

## 4. Proving and verification

- The verifier is Nethermind's UltraHonk Soroban verifier at a pinned revision of the
  OpenZeppelin-audited line (`docs/VERSIONS.md`). Re-check for newer audited releases and
  re-measure budgets before launch.
- Proofs from this verifier are **non-ZK** (`docs/research/2026-12-11-verifier-spike.md`): the
  public outputs are hashes and deal-public values, and the email stays on the device, but a
  hiding (ZK) flavour should replace it when the verifier supports one.
- Real-bank templates need Gate 0 evidence per bank (`docs/BANKS.md`), plus a monitoring job that
  alerts when a bank changes its alert format, because a template mismatch stops auto-release.

## 5. Operations

- Teller runs on the merchant's machine with only the scoped teller key. The hosted demo desk
  (where the API holds merchant keys) is a testnet convenience and must not exist on mainnet.
- The fee relayer keeps its allowlist (T22) and gets a funded budget with alerts; channels and
  limits are sized to real traffic.
- Indexer and API: managed Postgres with backups; the indexer resumes from its cursor.
- Publish reproducible wasm builds and their hashes for every release, and verify them on-chain.

## 6. Legal framing (not legal advice)

No Fake Alert is **settlement protection** for payments people already make to each other. It
doesn't hold naira, set rates, match orders for a fee or take custody beyond the escrow
contract. The rate reference is shown as indicative only and from a neutral source, since
showing parallel-market naira rates has drawn regulator attention in Nigeria before. Before a
mainnet launch, get Nigerian counsel on SEC Nigeria's digital-asset rules and the CBN's position
on naira/crypto P2P, and decide whether KYC (the Didit path) must be mandatory.
