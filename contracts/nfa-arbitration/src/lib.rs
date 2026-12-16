//! # nfa-arbitration
//!
//! Decides "not received" disputes for nfa-escrow. It never holds money: bonds and the
//! escrowed amount stay in the escrow, which pays out when this contract calls
//! `apply_ruling`. That keeps one place where funds can move.
//!
//! Flow:
//! 1. The escrow opens a dispute (`open_dispute`) when the locker flags a debit claim (bond
//!    required from the payer) or when a stalled claim is escalated after 24h (no bonds).
//! 2. A flagged dispute waits for the payer to match the bond within the evidence window.
//!    If they don't, anyone can call `default_ruling` and the locker wins without an
//!    arbiter or fee (T17).
//! 3. Once the bond is matched (or immediately, for escalations) an arbiter is picked at
//!    random from the active set, never one of the two parties. They must `rule` before
//!    their deadline; otherwise anyone can `reassign` it to another arbiter (T18).
//! 4. A late credit proof or a manual release ends the dispute in the escrow, which calls
//!    `close_dispute`: no ruling and no fee (T29, T37).
#![no_std]

use nfa_interface::{CloseReason, EscrowClient, Party};
use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, Address, BytesN, Env, Vec,
};

const DAY_LEDGERS: u32 = 17_280;
const TTL_THRESHOLD: u32 = 30 * DAY_LEDGERS;
const TTL_EXTEND: u32 = 120 * DAY_LEDGERS;
/// Evidence entries per dispute, so a party can't bloat the entry.
const MAX_EVIDENCE: u32 = 20;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    NotInitialized = 1,
    NotEscrow = 2,
    DisputeExists = 3,
    DisputeNotFound = 4,
    NotOpen = 5,
    NotAssignedArbiter = 6,
    NotAParty = 7,
    TooMuchEvidence = 8,
    EvidenceWindowOpen = 9,
    BondMatched = 10,
    NoBondRequired = 11,
    DeadlineNotPassed = 12,
    NoArbiterAvailable = 13,
    AlreadyArbiter = 14,
    NotArbiter = 15,
    AlreadyAssigned = 16,
}

#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum DisputeState {
    /// Waiting for the payer's bond (flags) or an arbiter's ruling.
    Open = 0,
    /// An arbiter ruled for the payer.
    PayerWon = 1,
    /// An arbiter ruled for the locker.
    LockerWon = 2,
    /// The payer never matched the bond; the locker won by default.
    Defaulted = 3,
    /// Ended in the escrow by a late credit proof or a manual release.
    Closed = 4,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Evidence {
    pub by: Address,
    /// SHA-256 of the off-chain evidence bundle (screenshots, statements, session ID reveal).
    pub uri_hash: BytesN<32>,
    pub at: u64,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Dispute {
    pub deal_id: u64,
    pub payer: Address,
    pub locker: Address,
    pub payer_bond_required: bool,
    pub bond_matched: bool,
    pub opened_at: u64,
    /// The payer must match the bond by this time (flags only).
    pub match_by: u64,
    pub arbiter: Option<Address>,
    pub rule_by: u64,
    pub reassignments: u32,
    pub state: DisputeState,
    pub evidence: Vec<Evidence>,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Config {
    pub admin: Address,
    pub escrow: Address,
    /// How long the payer has to match a flag bond (and both sides to post evidence).
    pub evidence_window: u64,
    /// How long an assigned arbiter has to rule before the dispute can be reassigned.
    pub ruling_window: u64,
}

#[contracttype]
enum Key {
    Config,
    Arbiters,
    Dispute(u64),
    Open,
}

#[contractevent(topics = ["dispute_opened"])]
pub struct Opened {
    #[topic]
    pub deal_id: u64,
    pub payer_bond_required: bool,
    pub match_by: u64,
}

#[contractevent(topics = ["arbiter_assigned"])]
pub struct Assigned {
    #[topic]
    pub deal_id: u64,
    #[topic]
    pub arbiter: Address,
    pub rule_by: u64,
}

#[contractevent(topics = ["evidence"])]
pub struct EvidenceSubmitted {
    #[topic]
    pub deal_id: u64,
    pub by: Address,
    pub uri_hash: BytesN<32>,
}

#[contractevent(topics = ["ruled"])]
pub struct Ruled {
    #[topic]
    pub deal_id: u64,
    pub winner: Party,
    pub arbiter: Option<Address>,
}

#[contractevent(topics = ["dispute_closed"])]
pub struct Closed {
    #[topic]
    pub deal_id: u64,
    pub reason: CloseReason,
}

#[contractevent(topics = ["arbiter_set"])]
pub struct ArbiterSet {
    #[topic]
    pub arbiter: Address,
    pub active: bool,
}

fn config(env: &Env) -> Result<Config, Error> {
    env.storage()
        .instance()
        .extend_ttl(TTL_THRESHOLD, TTL_EXTEND);
    env.storage()
        .instance()
        .get(&Key::Config)
        .ok_or(Error::NotInitialized)
}

fn load(env: &Env, deal_id: u64) -> Result<Dispute, Error> {
    env.storage()
        .persistent()
        .get(&Key::Dispute(deal_id))
        .ok_or(Error::DisputeNotFound)
}

fn save(env: &Env, d: &Dispute) {
    let k = Key::Dispute(d.deal_id);
    env.storage().persistent().set(&k, d);
    env.storage()
        .persistent()
        .extend_ttl(&k, TTL_THRESHOLD, TTL_EXTEND);
}

fn arbiters(env: &Env) -> Vec<Address> {
    env.storage()
        .instance()
        .get(&Key::Arbiters)
        .unwrap_or(Vec::new(env))
}

fn open_list(env: &Env) -> Vec<u64> {
    env.storage()
        .persistent()
        .get(&Key::Open)
        .unwrap_or(Vec::new(env))
}

fn set_open(env: &Env, deal_id: u64, open: bool) {
    let mut l = open_list(env);
    if let Some(i) = l.first_index_of(deal_id) {
        l.remove(i);
    }
    if open {
        l.push_back(deal_id);
    }
    env.storage().persistent().set(&Key::Open, &l);
    env.storage()
        .persistent()
        .extend_ttl(&Key::Open, TTL_THRESHOLD, TTL_EXTEND);
}

fn now(env: &Env) -> u64 {
    env.ledger().timestamp()
}

/// Picks an active arbiter uniformly at random, never a party to the deal nor `exclude`
/// (the arbiter who just missed the deadline). With nobody eligible the dispute stays
/// unassigned rather than failing: failing here would stop the payer from matching the
/// bond and hand the locker a default win. `reassign` fills it later.
fn assign(env: &Env, cfg: &Config, d: &mut Dispute, exclude: Option<Address>) -> Result<(), Error> {
    let mut eligible = Vec::new(env);
    for a in arbiters(env).iter() {
        if a != d.payer && a != d.locker && Some(&a) != exclude.as_ref() {
            eligible.push_back(a);
        }
    }
    if eligible.is_empty() {
        d.arbiter = None;
        d.rule_by = 0;
        return Err(Error::NoArbiterAvailable);
    }
    let i: u64 = env.prng().gen_range(0..eligible.len() as u64);
    let a = eligible.get(i as u32).ok_or(Error::NoArbiterAvailable)?;
    d.arbiter = Some(a.clone());
    d.rule_by = now(env) + cfg.ruling_window;
    Assigned {
        deal_id: d.deal_id,
        arbiter: a,
        rule_by: d.rule_by,
    }
    .publish(env);
    Ok(())
}

fn finish(
    env: &Env,
    cfg: &Config,
    d: &mut Dispute,
    state: DisputeState,
    winner: Party,
    arbiter: Option<Address>,
) {
    d.state = state;
    save(env, d);
    set_open(env, d.deal_id, false);
    EscrowClient::new(env, &cfg.escrow).apply_ruling(&d.deal_id, &winner, &arbiter);
    Ruled {
        deal_id: d.deal_id,
        winner,
        arbiter,
    }
    .publish(env);
}

#[contract]
pub struct NfaArbitration;

#[contractimpl]
impl NfaArbitration {
    pub fn __constructor(env: Env, config: Config) {
        env.storage().instance().set(&Key::Config, &config);
    }

    pub fn config(env: Env) -> Result<Config, Error> {
        config(&env)
    }

    pub fn add_arbiter(env: Env, arbiter: Address) -> Result<(), Error> {
        config(&env)?.admin.require_auth();
        let mut l = arbiters(&env);
        if l.contains(&arbiter) {
            return Err(Error::AlreadyArbiter);
        }
        l.push_back(arbiter.clone());
        env.storage().instance().set(&Key::Arbiters, &l);
        ArbiterSet {
            arbiter,
            active: true,
        }
        .publish(&env);
        Ok(())
    }

    /// Removes an arbiter from future assignments. Disputes they already hold can be
    /// reassigned once their deadline passes.
    pub fn remove_arbiter(env: Env, arbiter: Address) -> Result<(), Error> {
        config(&env)?.admin.require_auth();
        let mut l = arbiters(&env);
        let i = l.first_index_of(&arbiter).ok_or(Error::NotArbiter)?;
        l.remove(i);
        env.storage().instance().set(&Key::Arbiters, &l);
        ArbiterSet {
            arbiter,
            active: false,
        }
        .publish(&env);
        Ok(())
    }

    pub fn arbiters(env: Env) -> Vec<Address> {
        arbiters(&env)
    }

    /// Hands admin rights to `new_admin` (e.g. a multisig). Both must sign, so a typo can't
    /// hand the arbiter set to an address nobody controls.
    pub fn transfer_admin(env: Env, new_admin: Address) -> Result<(), Error> {
        let mut cfg = config(&env)?;
        cfg.admin.require_auth();
        new_admin.require_auth();
        cfg.admin = new_admin;
        env.storage().instance().set(&Key::Config, &cfg);
        Ok(())
    }

    /// Escrow only. Escalations (`payer_bond_required = false`) go straight to an arbiter.
    pub fn open_dispute(
        env: Env,
        deal_id: u64,
        payer: Address,
        locker: Address,
        payer_bond_required: bool,
    ) -> Result<(), Error> {
        let cfg = config(&env)?;
        cfg.escrow.require_auth();
        if env.storage().persistent().has(&Key::Dispute(deal_id)) {
            return Err(Error::DisputeExists);
        }
        let t = now(&env);
        let mut d = Dispute {
            deal_id,
            payer,
            locker,
            payer_bond_required,
            bond_matched: false,
            opened_at: t,
            match_by: if payer_bond_required {
                t + cfg.evidence_window
            } else {
                0
            },
            arbiter: None,
            rule_by: 0,
            reassignments: 0,
            state: DisputeState::Open,
            evidence: Vec::new(&env),
        };
        if !payer_bond_required {
            let _ = assign(&env, &cfg, &mut d, None);
        }
        save(&env, &d);
        set_open(&env, deal_id, true);
        Opened {
            deal_id,
            payer_bond_required,
            match_by: d.match_by,
        }
        .publish(&env);
        Ok(())
    }

    /// Escrow only: the payer's bond is now held by the escrow, so an arbiter is assigned.
    pub fn bond_matched(env: Env, deal_id: u64) -> Result<(), Error> {
        let cfg = config(&env)?;
        cfg.escrow.require_auth();
        let mut d = load(&env, deal_id)?;
        if d.state != DisputeState::Open {
            return Err(Error::NotOpen);
        }
        if !d.payer_bond_required {
            return Err(Error::NoBondRequired);
        }
        if d.bond_matched {
            return Err(Error::BondMatched);
        }
        d.bond_matched = true;
        let _ = assign(&env, &cfg, &mut d, None);
        save(&env, &d);
        Ok(())
    }

    /// Escrow only: the deal settled another way (late credit proof or manual release).
    pub fn close_dispute(env: Env, deal_id: u64, reason: CloseReason) -> Result<(), Error> {
        let cfg = config(&env)?;
        cfg.escrow.require_auth();
        let mut d = load(&env, deal_id)?;
        if d.state != DisputeState::Open {
            return Err(Error::NotOpen);
        }
        d.state = DisputeState::Closed;
        save(&env, &d);
        set_open(&env, deal_id, false);
        Closed { deal_id, reason }.publish(&env);
        Ok(())
    }

    /// Either party records the hash of their off-chain evidence.
    pub fn submit_evidence(
        env: Env,
        deal_id: u64,
        by: Address,
        uri_hash: BytesN<32>,
    ) -> Result<(), Error> {
        by.require_auth();
        let mut d = load(&env, deal_id)?;
        if d.state != DisputeState::Open {
            return Err(Error::NotOpen);
        }
        if by != d.payer && by != d.locker {
            return Err(Error::NotAParty);
        }
        if d.evidence.len() >= MAX_EVIDENCE {
            return Err(Error::TooMuchEvidence);
        }
        d.evidence.push_back(Evidence {
            by: by.clone(),
            uri_hash: uri_hash.clone(),
            at: now(&env),
        });
        save(&env, &d);
        EvidenceSubmitted {
            deal_id,
            by,
            uri_hash,
        }
        .publish(&env);
        Ok(())
    }

    /// The assigned arbiter decides. The escrow pays out and takes the arbiter's fee from the loser's bond.
    pub fn rule(env: Env, deal_id: u64, winner: Party) -> Result<(), Error> {
        let cfg = config(&env)?;
        let mut d = load(&env, deal_id)?;
        if d.state != DisputeState::Open {
            return Err(Error::NotOpen);
        }
        let arbiter = d.arbiter.clone().ok_or(Error::NotAssignedArbiter)?;
        arbiter.require_auth();
        let state = match winner {
            Party::Payer => DisputeState::PayerWon,
            Party::Locker => DisputeState::LockerWon,
        };
        finish(&env, &cfg, &mut d, state, winner, Some(arbiter));
        Ok(())
    }

    /// Anyone, after the evidence window, if the payer never matched the bond: the locker wins (T17).
    pub fn default_ruling(env: Env, deal_id: u64) -> Result<(), Error> {
        let cfg = config(&env)?;
        let mut d = load(&env, deal_id)?;
        if d.state != DisputeState::Open {
            return Err(Error::NotOpen);
        }
        if !d.payer_bond_required {
            return Err(Error::NoBondRequired);
        }
        if d.bond_matched {
            return Err(Error::BondMatched);
        }
        if now(&env) <= d.match_by {
            return Err(Error::EvidenceWindowOpen);
        }
        finish(
            &env,
            &cfg,
            &mut d,
            DisputeState::Defaulted,
            Party::Locker,
            None,
        );
        Ok(())
    }

    /// Anyone, once the assigned arbiter's deadline has passed: a different arbiter takes
    /// over (T18). Also assigns one to a dispute that is waiting for an arbiter.
    pub fn reassign(env: Env, deal_id: u64) -> Result<(), Error> {
        let cfg = config(&env)?;
        let mut d = load(&env, deal_id)?;
        if d.state != DisputeState::Open {
            return Err(Error::NotOpen);
        }
        if d.payer_bond_required && !d.bond_matched {
            return Err(Error::NotAssignedArbiter);
        }
        let current = d.arbiter.clone();
        if current.is_some() && now(&env) <= d.rule_by {
            return Err(Error::DeadlineNotPassed);
        }
        assign(&env, &cfg, &mut d, current.clone())?;
        if current.is_some() {
            d.reassignments += 1;
        }
        save(&env, &d);
        Ok(())
    }

    pub fn dispute(env: Env, deal_id: u64) -> Result<Dispute, Error> {
        load(&env, deal_id)
    }

    /// Deal ids of disputes still open (the arbiter console's queue).
    pub fn open_disputes(env: Env) -> Vec<u64> {
        open_list(&env)
    }
}

#[cfg(test)]
mod test;
