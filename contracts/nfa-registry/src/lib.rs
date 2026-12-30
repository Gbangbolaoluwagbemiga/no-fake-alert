//! # nfa-registry
//!
//! The registry is the one trusted input in No Fake Alert: it says which DKIM key signs a
//! bank's alerts. It is trusted but transparent:
//! - adding a key is **timelocked** (48h on mainnet, short on testnet), so users and
//!   integrators see every change coming (`KeyProposed` event) and the public changelog
//!   on /banks is built from events;
//! - **revoking** a key is immediate (emergency response if a bank key leaks);
//! - every entry pins **two** domains, the DKIM signing domain `d=` and the `From:` domain,
//!   which must both match the same entry (T6, T27);
//! - keys have validity windows, so rotation never invalidates old alerts by accident (T12).
//!
//! The admin should be a multisig account (a Stellar account with signer weights, or a
//! smart account); `transfer_admin` hands control over. See docs/MAINNET.md.
#![no_std]

use nfa_interface::{AlertKind, BindingMethod};
use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, Address, BytesN, Env,
    String, Symbol, Vec,
};

const DAY_LEDGERS: u32 = 17_280;
const TTL_THRESHOLD: u32 = 30 * DAY_LEDGERS;
const TTL_EXTEND: u32 = 120 * DAY_LEDGERS;

/// `kind_mask` bits.
pub const KIND_CREDIT: u32 = 1;
pub const KIND_DEBIT: u32 = 2;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    NotInitialized = 1,
    UnknownProposal = 2,
    TimelockNotElapsed = 3,
    UnknownKey = 4,
    InvalidWindow = 5,
    InvalidKindMask = 6,
    DuplicateKey = 7,
    /// The proposal is older than a revocation of its key or a change of admin.
    ProposalSuperseded = 8,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct KeyEntry {
    pub dkim_domain_hash: BytesN<32>,
    pub from_domain_hash: BytesN<32>,
    /// DKIM selector (`s=`), for humans and tooling; the proof binds the key by `key_hash`.
    pub selector: String,
    pub key_hash: BytesN<32>,
    pub key_bits: u32,
    pub binding: BindingMethod,
    /// Alerts dated in [valid_from, valid_until) are accepted; valid_until = 0 means open-ended.
    pub valid_from: u64,
    pub valid_until: u64,
    pub kind_mask: u32,
    pub revoked: bool,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct KeyProposal {
    pub bank_id: Symbol,
    pub entry: KeyEntry,
    pub eta: u64,
}

#[contracttype]
#[derive(Clone)]
enum Key {
    Admin,
    Timelock,
    NextProposal,
    Proposal(u32),
    Bank(Symbol),
    Banks,
    /// Lowest proposal id that may still run, for one bank's key.
    Floor(Symbol, BytesN<32>),
    /// Lowest proposal id that may still run, set when the admin changes.
    AdminFloor,
}

#[contractevent(topics = ["key_proposed"])]
pub struct KeyProposed {
    #[topic]
    pub bank_id: Symbol,
    pub proposal_id: u32,
    pub key_hash: BytesN<32>,
    pub selector: String,
    pub key_bits: u32,
    pub valid_from: u64,
    pub valid_until: u64,
    pub eta: u64,
}

#[contractevent(topics = ["key_added"])]
pub struct KeyAdded {
    #[topic]
    pub bank_id: Symbol,
    pub proposal_id: u32,
    pub key_hash: BytesN<32>,
}

#[contractevent(topics = ["proposal_cancelled"])]
pub struct ProposalCancelled {
    #[topic]
    pub bank_id: Symbol,
    pub proposal_id: u32,
    pub key_hash: BytesN<32>,
}

#[contractevent(topics = ["key_revoked"])]
pub struct KeyRevoked {
    #[topic]
    pub bank_id: Symbol,
    pub key_hash: BytesN<32>,
}

#[contract]
pub struct NfaRegistry;

fn require_admin(env: &Env) -> Result<(), Error> {
    let admin: Address = env
        .storage()
        .instance()
        .get(&Key::Admin)
        .ok_or(Error::NotInitialized)?;
    admin.require_auth();
    Ok(())
}

fn keys_of(env: &Env, bank_id: &Symbol) -> Vec<KeyEntry> {
    let key = Key::Bank(bank_id.clone());
    let v = env
        .storage()
        .persistent()
        .get(&key)
        .unwrap_or(Vec::new(env));
    if !v.is_empty() {
        env.storage()
            .persistent()
            .extend_ttl(&key, TTL_THRESHOLD, TTL_EXTEND);
    }
    v
}

/// Proposals numbered below the floor can never run. A revocation or a change of admin raises
/// it, so an old approval can't undo a later decision once its timelock passes.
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
impl NfaRegistry {
    pub fn __constructor(env: Env, admin: Address, timelock_secs: u64) {
        env.storage().instance().set(&Key::Admin, &admin);
        env.storage().instance().set(&Key::Timelock, &timelock_secs);
    }

    pub fn admin(env: Env) -> Option<Address> {
        env.storage().instance().get(&Key::Admin)
    }

    pub fn timelock(env: Env) -> u64 {
        env.storage().instance().get(&Key::Timelock).unwrap_or(0)
    }

    /// Hands admin rights to `new_admin`. Both must sign. Proposals the old admin left pending can
    /// no longer run: the new admin proposes again what it wants.
    pub fn transfer_admin(env: Env, new_admin: Address) -> Result<(), Error> {
        require_admin(&env)?;
        new_admin.require_auth();
        env.storage().instance().set(&Key::Admin, &new_admin);
        env.storage()
            .instance()
            .set(&Key::AdminFloor, &next_proposal(&env));
        Ok(())
    }

    /// Proposes a bank key. It only counts after `execute_key`, once the timelock has passed.
    pub fn propose_key(env: Env, bank_id: Symbol, entry: KeyEntry) -> Result<u32, Error> {
        require_admin(&env)?;
        if entry.valid_until != 0 && entry.valid_until <= entry.valid_from {
            return Err(Error::InvalidWindow);
        }
        if entry.kind_mask == 0 || entry.kind_mask & !(KIND_CREDIT | KIND_DEBIT) != 0 {
            return Err(Error::InvalidKindMask);
        }
        let mut entry = entry;
        entry.revoked = false;
        let id: u32 = env
            .storage()
            .instance()
            .get(&Key::NextProposal)
            .unwrap_or(0);
        let eta = env.ledger().timestamp() + Self::timelock(env.clone());
        env.storage().persistent().set(
            &Key::Proposal(id),
            &KeyProposal {
                bank_id: bank_id.clone(),
                entry: entry.clone(),
                eta,
            },
        );
        env.storage().instance().set(&Key::NextProposal, &(id + 1));
        env.storage()
            .instance()
            .extend_ttl(TTL_THRESHOLD, TTL_EXTEND);
        KeyProposed {
            bank_id,
            proposal_id: id,
            key_hash: entry.key_hash,
            selector: entry.selector,
            key_bits: entry.key_bits,
            valid_from: entry.valid_from,
            valid_until: entry.valid_until,
            eta,
        }
        .publish(&env);
        Ok(id)
    }

    /// Withdraws a pending proposal, immediately. The timelock is only useful if a bad key can be
    /// stopped while it waits.
    pub fn cancel_proposal(env: Env, proposal_id: u32) -> Result<(), Error> {
        require_admin(&env)?;
        let pkey = Key::Proposal(proposal_id);
        let p: KeyProposal = env
            .storage()
            .persistent()
            .get(&pkey)
            .ok_or(Error::UnknownProposal)?;
        env.storage().persistent().remove(&pkey);
        ProposalCancelled {
            bank_id: p.bank_id,
            proposal_id,
            key_hash: p.entry.key_hash,
        }
        .publish(&env);
        Ok(())
    }

    /// Adds a proposed key once its timelock has passed. Anyone may call it, except for a proposal
    /// that was cancelled or superseded.
    pub fn execute_key(env: Env, proposal_id: u32) -> Result<(), Error> {
        let pkey = Key::Proposal(proposal_id);
        let p: KeyProposal = env
            .storage()
            .persistent()
            .get(&pkey)
            .ok_or(Error::UnknownProposal)?;
        if env.ledger().timestamp() < p.eta {
            return Err(Error::TimelockNotElapsed);
        }
        let floor = Key::Floor(p.bank_id.clone(), p.entry.key_hash.clone());
        if superseded(&env, &floor, proposal_id) {
            return Err(Error::ProposalSuperseded);
        }
        let mut keys = keys_of(&env, &p.bank_id);
        if keys.iter().any(|k| {
            k.key_hash == p.entry.key_hash
                && k.dkim_domain_hash == p.entry.dkim_domain_hash
                && !k.revoked
        }) {
            return Err(Error::DuplicateKey);
        }
        env.storage().persistent().remove(&pkey);
        keys.push_back(p.entry.clone());
        let bkey = Key::Bank(p.bank_id.clone());
        env.storage().persistent().set(&bkey, &keys);
        env.storage()
            .persistent()
            .extend_ttl(&bkey, TTL_THRESHOLD, TTL_EXTEND);
        let mut banks: Vec<Symbol> = env
            .storage()
            .persistent()
            .get(&Key::Banks)
            .unwrap_or(Vec::new(&env));
        if !banks.contains(&p.bank_id) {
            banks.push_back(p.bank_id.clone());
            env.storage().persistent().set(&Key::Banks, &banks);
        }
        env.storage()
            .persistent()
            .extend_ttl(&Key::Banks, TTL_THRESHOLD, TTL_EXTEND);
        KeyAdded {
            bank_id: p.bank_id,
            proposal_id,
            key_hash: p.entry.key_hash,
        }
        .publish(&env);
        Ok(())
    }

    /// Revokes every entry with `key_hash` for `bank_id`, immediately. Proposals already pending for
    /// that key can't bring it back: that takes a new proposal.
    pub fn revoke_key(env: Env, bank_id: Symbol, key_hash: BytesN<32>) -> Result<(), Error> {
        require_admin(&env)?;
        let mut keys = keys_of(&env, &bank_id);
        let mut found = false;
        for i in 0..keys.len() {
            let mut k = keys.get_unchecked(i);
            if k.key_hash == key_hash && !k.revoked {
                k.revoked = true;
                keys.set(i, k);
                found = true;
            }
        }
        if !found {
            return Err(Error::UnknownKey);
        }
        env.storage()
            .persistent()
            .set(&Key::Bank(bank_id.clone()), &keys);
        let floor = Key::Floor(bank_id.clone(), key_hash.clone());
        raise_floor(&env, &floor, next_proposal(&env));
        KeyRevoked { bank_id, key_hash }.publish(&env);
        Ok(())
    }

    /// True if one live entry for `bank_id` has this key and both domains, covers
    /// `timestamp`, and allows alerts of `kind`.
    pub fn is_valid(
        env: Env,
        bank_id: Symbol,
        key_hash: BytesN<32>,
        dkim_domain_hash: BytesN<32>,
        from_domain_hash: BytesN<32>,
        timestamp: u64,
        kind: AlertKind,
    ) -> bool {
        let bit = match kind {
            AlertKind::Credit => KIND_CREDIT,
            AlertKind::Debit => KIND_DEBIT,
        };
        keys_of(&env, &bank_id).iter().any(|k| {
            !k.revoked
                && k.key_hash == key_hash
                && k.dkim_domain_hash == dkim_domain_hash
                && k.from_domain_hash == from_domain_hash
                && k.kind_mask & bit != 0
                && timestamp >= k.valid_from
                && (k.valid_until == 0 || timestamp < k.valid_until)
        })
    }

    pub fn keys(env: Env, bank_id: Symbol) -> Vec<KeyEntry> {
        keys_of(&env, &bank_id)
    }

    pub fn banks(env: Env) -> Vec<Symbol> {
        env.storage()
            .persistent()
            .get(&Key::Banks)
            .unwrap_or(Vec::new(&env))
    }

    pub fn proposal(env: Env, proposal_id: u32) -> Option<KeyProposal> {
        env.storage().persistent().get(&Key::Proposal(proposal_id))
    }
}

#[cfg(test)]
mod test;
