//! # nfa-verifier
//!
//! Adapter between No Fake Alert and Nethermind's UltraHonk verifier
//! (`ultrahonk_soroban_verifier`, see docs/VERSIONS.md and D-028).
//!
//! - **Circuits** are registered per `circuit_id` with the bank, alert kind, recipient
//!   binding and proof system (zero-knowledge or not) they prove. Registration is timelocked so users can see a new circuit coming;
//!   revocation is immediate (emergency). The verification key is never taken from a caller.
//! - **verify** checks a proof and decodes the 14 public outputs into [`PaymentFacts`].
//! - **Nullifiers** are global: one alert email can settle one payment, across every app
//!   that integrates NFA. Only allowlisted consumer contracts can consume one, for
//!   themselves, so nobody can front-run a release by burning its nullifier.
#![no_std]

use nfa_interface::{
    AlertKind, BindingMethod, CircuitInfo, PaymentFacts, ProofSystem, VerifierError as Error,
    NUM_PUBLIC_INPUTS,
};
use soroban_sdk::{
    contract, contractevent, contractimpl, contracttype, Address, Bytes, BytesN, Env, Symbol, Vec,
};
use ultrahonk_soroban_verifier::{Flavour, UltraHonkVerifier};

const DAY_LEDGERS: u32 = 17_280;
const TTL_THRESHOLD: u32 = 30 * DAY_LEDGERS;
const TTL_EXTEND: u32 = 120 * DAY_LEDGERS;

#[contracttype]
#[derive(Clone)]
enum Key {
    Admin,
    Timelock,
    NextProposal,
    Proposal(u32),
    Circuit(Symbol),
    Consumer(Address),
    Nullifier(BytesN<32>),
    /// Lowest proposal id that may still run, for one circuit.
    Floor(Symbol),
    /// Lowest proposal id that may still run, set when the admin changes.
    AdminFloor,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct CircuitEntry {
    pub info: CircuitInfo,
    pub vk: Bytes,
    pub active: bool,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Proposal {
    pub circuit_id: Symbol,
    pub entry: CircuitEntry,
    /// Earliest ledger time at which `execute_circuit` may run.
    pub eta: u64,
}

#[contractevent(topics = ["circuit_proposed"])]
pub struct CircuitProposed {
    #[topic]
    pub circuit_id: Symbol,
    pub proposal_id: u32,
    pub bank_id: Symbol,
    pub vk_hash: BytesN<32>,
    pub eta: u64,
}

#[contractevent(topics = ["circuit_registered"])]
pub struct CircuitRegistered {
    #[topic]
    pub circuit_id: Symbol,
    pub proposal_id: u32,
    pub vk_hash: BytesN<32>,
}

#[contractevent(topics = ["proposal_cancelled"])]
pub struct ProposalCancelled {
    #[topic]
    pub circuit_id: Symbol,
    pub proposal_id: u32,
}

#[contractevent(topics = ["circuit_revoked"])]
pub struct CircuitRevoked {
    #[topic]
    pub circuit_id: Symbol,
}

#[contractevent(topics = ["consumer_set"])]
pub struct ConsumerSet {
    #[topic]
    pub consumer: Address,
    pub allowed: bool,
}

#[contractevent(topics = ["nullifier_used"])]
pub struct NullifierUsed {
    #[topic]
    pub nullifier: BytesN<32>,
    pub consumer: Address,
}

#[contract]
pub struct NfaVerifier;

fn admin(env: &Env) -> Result<Address, Error> {
    env.storage()
        .instance()
        .get(&Key::Admin)
        .ok_or(Error::NotInitialized)
}

fn require_admin(env: &Env) -> Result<(), Error> {
    admin(env)?.require_auth();
    Ok(())
}

fn bump_instance(env: &Env) {
    env.storage()
        .instance()
        .extend_ttl(TTL_THRESHOLD, TTL_EXTEND);
}

/// A public input that must be a small number: the top 24 bytes must be zero.
fn small(b: &BytesN<32>) -> Result<u64, Error> {
    let a = b.to_array();
    if a[..24].iter().any(|x| *x != 0) {
        return Err(Error::PublicInputOutOfRange);
    }
    let mut n = [0u8; 8];
    n.copy_from_slice(&a[24..]);
    Ok(u64::from_be_bytes(n))
}

fn small_u32(b: &BytesN<32>) -> Result<u32, Error> {
    u32::try_from(small(b)?).map_err(|_| Error::PublicInputOutOfRange)
}

/// The upstream verifier flavour for a registered proof system.
fn flavour(system: ProofSystem) -> Flavour {
    match system {
        ProofSystem::UltraHonkKeccak => Flavour::NonZk,
        ProofSystem::UltraHonkKeccakZk => Flavour::Zk,
    }
}

fn load_circuit(env: &Env, circuit_id: &Symbol) -> Result<CircuitEntry, Error> {
    let key = Key::Circuit(circuit_id.clone());
    let entry: CircuitEntry = env
        .storage()
        .persistent()
        .get(&key)
        .ok_or(Error::UnknownCircuit)?;
    env.storage()
        .persistent()
        .extend_ttl(&key, TTL_THRESHOLD, TTL_EXTEND);
    Ok(entry)
}

/// Proposals numbered below the floor can never run. A revocation, a newer activation or a change
/// of admin raises it, so an old approval can't undo a later decision once its timelock passes.
fn raise_floor(env: &Env, key: &Key, floor: u32) {
    env.storage().persistent().set(key, &floor);
    env.storage()
        .persistent()
        .extend_ttl(key, TTL_THRESHOLD, TTL_EXTEND);
}

fn next_proposal(env: &Env) -> u32 {
    env.storage()
        .instance()
        .get(&Key::NextProposal)
        .unwrap_or(0)
}

fn superseded(env: &Env, key: &Key, proposal_id: u32) -> bool {
    let admin_floor: u32 = env.storage().instance().get(&Key::AdminFloor).unwrap_or(0);
    let floor: u32 = env.storage().persistent().get(key).unwrap_or(0);
    proposal_id < admin_floor.max(floor)
}

#[contractimpl]
impl NfaVerifier {
    /// `timelock_secs`: delay between proposing and activating a circuit. 48h on mainnet;
    /// short on testnet so the demo can register circuits (see README).
    pub fn __constructor(env: Env, admin: Address, timelock_secs: u64) {
        env.storage().instance().set(&Key::Admin, &admin);
        env.storage().instance().set(&Key::Timelock, &timelock_secs);
        env.storage().instance().set(&Key::NextProposal, &0u32);
    }

    pub fn admin(env: Env) -> Result<Address, Error> {
        admin(&env)
    }

    pub fn timelock(env: Env) -> u64 {
        env.storage().instance().get(&Key::Timelock).unwrap_or(0)
    }

    /// Hands admin rights to `new_admin` (e.g. a multisig account). Both must sign. Proposals the
    /// old admin left pending can no longer run: the new admin proposes again what it wants.
    pub fn transfer_admin(env: Env, new_admin: Address) -> Result<(), Error> {
        require_admin(&env)?;
        new_admin.require_auth();
        env.storage().instance().set(&Key::Admin, &new_admin);
        env.storage()
            .instance()
            .set(&Key::AdminFloor, &next_proposal(&env));
        Ok(())
    }

    /// Proposes `vk` for `circuit_id`. It becomes usable after the timelock, via `execute_circuit`.
    /// `proof_system` says which UltraHonk flavour `vk` was written for; the key is parsed
    /// with that flavour now, so a mislabelled key is rejected before anyone relies on it.
    pub fn propose_circuit(
        env: Env,
        circuit_id: Symbol,
        bank_id: Symbol,
        kind: AlertKind,
        binding: BindingMethod,
        proof_system: ProofSystem,
        vk: Bytes,
    ) -> Result<u32, Error> {
        require_admin(&env)?;
        UltraHonkVerifier::new(&env, flavour(proof_system), &vk)
            .map_err(|_| Error::InvalidVerificationKey)?;
        let vk_hash: BytesN<32> = env.crypto().sha256(&vk).into();
        let id: u32 = env
            .storage()
            .instance()
            .get(&Key::NextProposal)
            .unwrap_or(0);
        let eta = env.ledger().timestamp() + Self::timelock(env.clone());
        let entry = CircuitEntry {
            info: CircuitInfo {
                bank_id: bank_id.clone(),
                kind,
                binding,
                proof_system,
                vk_hash: vk_hash.clone(),
            },
            vk,
            active: true,
        };
        env.storage().persistent().set(
            &Key::Proposal(id),
            &Proposal {
                circuit_id: circuit_id.clone(),
                entry,
                eta,
            },
        );
        env.storage().instance().set(&Key::NextProposal, &(id + 1));
        bump_instance(&env);
        CircuitProposed {
            circuit_id,
            proposal_id: id,
            bank_id,
            vk_hash,
            eta,
        }
        .publish(&env);
        Ok(id)
    }

    /// Withdraws a pending proposal, immediately. The timelock is only useful if a bad change can
    /// be stopped while it waits.
    pub fn cancel_proposal(env: Env, proposal_id: u32) -> Result<(), Error> {
        require_admin(&env)?;
        let key = Key::Proposal(proposal_id);
        let p: Proposal = env
            .storage()
            .persistent()
            .get(&key)
            .ok_or(Error::UnknownProposal)?;
        env.storage().persistent().remove(&key);
        ProposalCancelled {
            circuit_id: p.circuit_id,
            proposal_id,
        }
        .publish(&env);
        Ok(())
    }

    /// Activates a proposal once its timelock has passed. Anyone may call it, except for a proposal
    /// that was cancelled or superseded.
    pub fn execute_circuit(env: Env, proposal_id: u32) -> Result<(), Error> {
        let key = Key::Proposal(proposal_id);
        let p: Proposal = env
            .storage()
            .persistent()
            .get(&key)
            .ok_or(Error::UnknownProposal)?;
        if env.ledger().timestamp() < p.eta {
            return Err(Error::TimelockNotElapsed);
        }
        let floor = Key::Floor(p.circuit_id.clone());
        if superseded(&env, &floor, proposal_id) {
            return Err(Error::ProposalSuperseded);
        }
        env.storage().persistent().remove(&key);
        raise_floor(&env, &floor, proposal_id + 1);
        let ckey = Key::Circuit(p.circuit_id.clone());
        env.storage().persistent().set(&ckey, &p.entry);
        env.storage()
            .persistent()
            .extend_ttl(&ckey, TTL_THRESHOLD, TTL_EXTEND);
        CircuitRegistered {
            circuit_id: p.circuit_id,
            proposal_id,
            vk_hash: p.entry.info.vk_hash,
        }
        .publish(&env);
        Ok(())
    }

    /// Disables a circuit immediately (e.g. a template bug). Proofs for it are rejected from now on,
    /// and proposals already pending for it can't switch it back on: that takes a new proposal.
    pub fn revoke_circuit(env: Env, circuit_id: Symbol) -> Result<(), Error> {
        require_admin(&env)?;
        let mut entry = load_circuit(&env, &circuit_id)?;
        entry.active = false;
        env.storage()
            .persistent()
            .set(&Key::Circuit(circuit_id.clone()), &entry);
        raise_floor(&env, &Key::Floor(circuit_id.clone()), next_proposal(&env));
        CircuitRevoked { circuit_id }.publish(&env);
        Ok(())
    }

    pub fn circuit(env: Env, circuit_id: Symbol) -> Result<CircuitInfo, Error> {
        Ok(load_circuit(&env, &circuit_id)?.info)
    }

    /// The stored verification key, so anyone can check it matches the published circuit.
    pub fn vk(env: Env, circuit_id: Symbol) -> Result<Bytes, Error> {
        Ok(load_circuit(&env, &circuit_id)?.vk)
    }

    /// Verifies `proof` against the registered key and decodes what it proves.
    pub fn verify(
        env: Env,
        circuit_id: Symbol,
        proof: Bytes,
        public_inputs: Vec<BytesN<32>>,
    ) -> Result<PaymentFacts, Error> {
        let entry = load_circuit(&env, &circuit_id)?;
        if !entry.active {
            return Err(Error::CircuitRevoked);
        }
        if public_inputs.len() != NUM_PUBLIC_INPUTS {
            return Err(Error::WrongPublicInputCount);
        }
        let mut flat = Bytes::new(&env);
        for pi in public_inputs.iter() {
            flat.extend_from_array(&pi.to_array());
        }
        // The verifier checks the proof length for the flavour itself.
        let verifier = UltraHonkVerifier::new(&env, flavour(entry.info.proof_system), &entry.vk)
            .map_err(|_| Error::InvalidVerificationKey)?;
        verifier
            .verify(&proof, &flat)
            .map_err(|_| Error::InvalidProof)?;

        let pi = |i: u32| public_inputs.get_unchecked(i);
        let kind = match small(&pi(5))? {
            0 => AlertKind::Credit,
            1 => AlertKind::Debit,
            _ => return Err(Error::PublicInputOutOfRange),
        };
        // The circuit hard-codes its kind; a mismatch would mean a mis-registered circuit.
        if kind != entry.info.kind {
            return Err(Error::PublicInputOutOfRange);
        }
        Ok(PaymentFacts {
            circuit_id,
            bank_id: entry.info.bank_id,
            kind,
            binding: entry.info.binding,
            key_hash: pi(0),
            dkim_domain_hash: pi(1),
            from_domain_hash: pi(2),
            to_hash: pi(3),
            nullifier: pi(4),
            amount_kobo: small(&pi(6))?,
            reference: pi(7),
            account_last4: small_u32(&pi(8))?,
            timestamp: small(&pi(9))?,
            recipient_last4: small_u32(&pi(10))?,
            recipient_name_hash: pi(11),
            session_id_hash: pi(12),
            sender_name_hash: pi(13),
        })
    }

    /// Allows or disallows a contract (e.g. nfa-escrow) to consume nullifiers.
    pub fn set_consumer(env: Env, consumer: Address, allowed: bool) -> Result<(), Error> {
        require_admin(&env)?;
        let key = Key::Consumer(consumer.clone());
        if allowed {
            env.storage().persistent().set(&key, &true);
            env.storage()
                .persistent()
                .extend_ttl(&key, TTL_THRESHOLD, TTL_EXTEND);
        } else {
            env.storage().persistent().remove(&key);
        }
        ConsumerSet { consumer, allowed }.publish(&env);
        Ok(())
    }

    pub fn is_consumer(env: Env, consumer: Address) -> bool {
        env.storage().persistent().has(&Key::Consumer(consumer))
    }

    /// Marks an alert as used everywhere. `consumer` must authorise (a contract does so by
    /// being the direct caller) and be allowlisted.
    pub fn consume_nullifier(
        env: Env,
        consumer: Address,
        nullifier: BytesN<32>,
    ) -> Result<(), Error> {
        consumer.require_auth();
        if !Self::is_consumer(env.clone(), consumer.clone()) {
            return Err(Error::NotAConsumer);
        }
        let key = Key::Nullifier(nullifier.clone());
        if env.storage().persistent().has(&key) {
            return Err(Error::NullifierUsed);
        }
        env.storage().persistent().set(&key, &consumer);
        env.storage()
            .persistent()
            .extend_ttl(&key, TTL_THRESHOLD, TTL_EXTEND);
        NullifierUsed {
            nullifier,
            consumer,
        }
        .publish(&env);
        Ok(())
    }

    pub fn is_nullifier_used(env: Env, nullifier: BytesN<32>) -> bool {
        env.storage().persistent().has(&Key::Nullifier(nullifier))
    }
}

#[cfg(test)]
mod test;
