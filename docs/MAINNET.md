# Mainnet readiness

No Fake Alert runs on Stellar **testnet** today. This is what changes before real money, and why.

## 1. Admin and governance

| Today (testnet) | Mainnet |
|---|---|
| On testnet the admin of the registry, verifier, escrow and arbitration is a 2-of-3 multisig account (`GAVA6PZ2…K6MQ`, D-029), but one person holds all three signer keys | The same mechanism with signers who are separate people on separate devices: a Stellar account with signer weights (e.g. 3-of-5 across separate people and devices) or a smart-account policy. `transfer_admin` (registry, verifier, arbitration) and the escrow's `set_config` admin field hand control over |
| Registry and verifier timelocks: 300 s | 48 h (constructor argument `timelock_secs`), so every new bank key or circuit is visible on `/banks` two days before it can be used |
| Windows shortened for demos (D-020) | `window_teller` 2 h, `window_classic` 4 h, `auto_flag_after` 30 min, `escalate_after` 24 h, `refund_grace` 1 h or more (how late bank alerts really arrive should decide it) |

What the admin **cannot** do, by construction (tests in `contracts/nfa-escrow/src/test.rs`):
- swap the escrow's verifier or registry, or replace an arbitration contract once set (`ConfigLocked`);
- set windows, bonds or fees outside safe bounds (`BadConfig`);
- withdraw or move any user's liquidity, bond or deal funds. There is no such function.

What the admin **can** do, and how it's contained:
- propose bank keys and circuits: timelocked, evented and shown in the public changelog;
- cancel a pending proposal (`cancel_proposal`, in the source since D-053; mainnet must launch with it);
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

- The verifier is Nethermind's UltraHonk Soroban verifier, pinned to `develop` @ `1b40928`
  (`docs/VERSIONS.md`). Re-check for newer audited releases and re-measure budgets before launch.
- **Zero-knowledge:** proofs are zero-knowledge since testnet release v3 (`UltraKeccakZKFlavor`,
  bb 6.1; D-028). The ZK code in the upstream verifier came after its OpenZeppelin audit, so a
  mainnet launch needs either a new audit of that code or our own review of it. Until then the
  non-hiding flavour stays registrable per circuit as a fallback.
- Real-bank templates need Gate 0 evidence per bank (`docs/BANKS.md`), plus a monitoring job that
  alerts when a bank changes its alert format, because a template mismatch stops auto-release.

## 4a. Post-quantum roadmap (honest version)

Today nothing in No Fake Alert is post-quantum secure end to end, and the README doesn't claim it is. What a large quantum computer would break, and what we can do:

| Layer | Today | Quantum risk | What we can do |
|---|---|---|---|
| The bank's DKIM signature | RSA-1024/2048, chosen by the bank | Shor's algorithm forges RSA signatures | Out of our hands until banks adopt post-quantum DKIM. The registry already stores a key type and size per bank key (`key_bits`), so a new key type is a new registry entry and a new circuit, not a redesign |
| The proof system | UltraHonk with KZG commitments on BN254 | Pairing-based, so not post-quantum | `nfa_verifier` is the only contract that knows the proof system. A hash-based STARK verifier (FRI, which is plausibly post-quantum) can be registered as a new circuit route once Soroban can verify one at an acceptable cost. Today STARK proofs are hundreds of KB, well past what one transaction can carry |
| Commitments, nullifiers, salted inbox and name hashes | Poseidon and SHA-256 | Grover's algorithm only halves the security bits, so 256-bit hashes keep about 128 bits | Already the post-quantum-safe part of the design |
| Account signatures (Ed25519, passkey P-256) | Stellar protocol | Shor's algorithm | Follows Stellar's own post-quantum migration. Smart accounts (passkeys) can rotate to new signer types without moving funds |

**The point is crypto-agility, not a post-quantum claim:**
- the escrow never touches the proof system or the bank key types;
- both sit behind `nfa_verifier` and `nfa_registry`, whose changes go through the timelock.

## 5. Operations

- Teller runs on the merchant's machine with only the scoped teller key. The hosted demo desk
  (where the API holds merchant keys) is a testnet convenience and must not exist on mainnet.
- The fee relayer keeps its allowlist (T22) and gets a funded budget with alerts; channels and
  limits are sized to real traffic.
- Indexer and API: managed Postgres with backups; the indexer resumes from its cursor.
- Storage rent: each contract extends new entries to 120 days (`TTL_EXTEND`), which is most of
  a write's rent. Before mainnet, size it against real rent prices (a shorter extension plus a
  periodic extender for live ads and open deals costs less; nullifiers must stay restorable, and
  an archived one still blocks reuse because reading it fails until it's restored). On testnet
  in December 2026 this rent made one order cost hundreds of XLM (D-035,
  [breakdown](BENCHMARKS.md#why-one-proof-cost-425-xlm)). Measure mainnet fees before setting any price.
- Publish reproducible wasm builds and their hashes for every release, and verify them on-chain.

## 6. Legal framing (not legal advice)

No Fake Alert is **settlement protection** for payments people already make to each other. It
doesn't hold naira, set rates, match orders for a fee or take custody beyond the escrow
contract. The rate reference is shown as indicative only and from a neutral source, since
showing parallel-market naira rates has drawn regulator attention in Nigeria before. Before a
mainnet launch, get Nigerian counsel on SEC Nigeria's digital-asset rules and the CBN's position
on naira/crypto P2P, and decide whether KYC (the Didit path) must be mandatory.
