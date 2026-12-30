extern crate std;

use super::*;
use soroban_sdk::{
    symbol_short,
    testutils::{Address as _, Ledger},
    Address, BytesN, Env, String,
};

const TIMELOCK: u64 = 172_800; // 48h

fn h(env: &Env, b: u8) -> BytesN<32> {
    BytesN::from_array(env, &[b; 32])
}

fn entry(env: &Env, key: u8, from: u64, until: u64) -> KeyEntry {
    KeyEntry {
        dkim_domain_hash: h(env, 1),
        from_domain_hash: h(env, 2),
        selector: String::from_str(env, "s2026"),
        key_hash: h(env, key),
        key_bits: 2048,
        binding: BindingMethod::ToAddress,
        valid_from: from,
        valid_until: until,
        kind_mask: KIND_CREDIT,
        revoked: false,
    }
}

fn setup() -> (Env, NfaRegistryClient<'static>, Address) {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().with_mut(|l| l.timestamp = 1_000_000);
    let admin = Address::generate(&env);
    let id = env.register(NfaRegistry, (admin.clone(), TIMELOCK));
    (env.clone(), NfaRegistryClient::new(&env, &id), admin)
}

fn add(env: &Env, c: &NfaRegistryClient, e: KeyEntry) {
    let pid = c.propose_key(&symbol_short!("GTBANK"), &e);
    env.ledger().with_mut(|l| l.timestamp += TIMELOCK);
    c.execute_key(&pid);
}

fn valid(
    env: &Env,
    c: &NfaRegistryClient,
    key: u8,
    d: u8,
    f: u8,
    ts: u64,
    kind: AlertKind,
) -> bool {
    c.is_valid(
        &symbol_short!("GTBANK"),
        &h(env, key),
        &h(env, d),
        &h(env, f),
        &ts,
        &kind,
    )
}

#[test]
fn t13_key_additions_wait_for_the_timelock() {
    let (env, c, _) = setup();
    let pid = c.propose_key(&symbol_short!("GTBANK"), &entry(&env, 9, 0, 0));
    assert_eq!(c.try_execute_key(&pid), Err(Ok(Error::TimelockNotElapsed)));
    assert!(!valid(&env, &c, 9, 1, 2, 2_000_000, AlertKind::Credit));
    env.ledger().with_mut(|l| l.timestamp += TIMELOCK - 1);
    assert_eq!(c.try_execute_key(&pid), Err(Ok(Error::TimelockNotElapsed)));
    env.ledger().with_mut(|l| l.timestamp += 1);
    c.execute_key(&pid);
    assert!(valid(&env, &c, 9, 1, 2, 2_000_000, AlertKind::Credit));
    assert_eq!(c.banks().len(), 1);
}

#[test]
fn t13_only_the_admin_can_propose_or_revoke() {
    let env = Env::default();
    let admin = Address::generate(&env);
    let id = env.register(NfaRegistry, (admin, TIMELOCK));
    let c = NfaRegistryClient::new(&env, &id);
    // no auths mocked: the admin's signature is missing
    assert!(c
        .try_propose_key(&symbol_short!("GTBANK"), &entry(&env, 9, 0, 0))
        .is_err());
    assert!(c
        .try_revoke_key(&symbol_short!("GTBANK"), &h(&env, 9))
        .is_err());
}

#[test]
fn t13_revocation_is_immediate() {
    let (env, c, _) = setup();
    add(&env, &c, entry(&env, 9, 0, 0));
    c.revoke_key(&symbol_short!("GTBANK"), &h(&env, 9));
    assert!(!valid(&env, &c, 9, 1, 2, 2_000_000, AlertKind::Credit));
    assert_eq!(
        c.try_revoke_key(&symbol_short!("GTBANK"), &h(&env, 9)),
        Err(Ok(Error::UnknownKey))
    );
}

#[test]
fn t12_key_rotation_uses_validity_windows() {
    let (env, c, _) = setup();
    add(&env, &c, entry(&env, 9, 0, 1_500_000)); // old key until 1.5M
    add(&env, &c, entry(&env, 10, 1_500_000, 0)); // new key from 1.5M
    assert!(valid(&env, &c, 9, 1, 2, 1_499_999, AlertKind::Credit));
    assert!(!valid(&env, &c, 9, 1, 2, 1_500_000, AlertKind::Credit));
    assert!(!valid(&env, &c, 10, 1, 2, 1_499_999, AlertKind::Credit));
    assert!(valid(&env, &c, 10, 1, 2, 1_500_000, AlertKind::Credit));
}

#[test]
fn t6_t27_both_domains_must_match_the_same_entry() {
    let (env, c, _) = setup();
    add(&env, &c, entry(&env, 9, 0, 0));
    assert!(!valid(&env, &c, 9, 3, 2, 2_000_000, AlertKind::Credit)); // wrong d= (e.g. a shared provider)
    assert!(!valid(&env, &c, 9, 1, 3, 2_000_000, AlertKind::Credit)); // wrong From: domain
    assert!(!valid(&env, &c, 8, 1, 2, 2_000_000, AlertKind::Credit)); // wrong key
}

#[test]
fn kind_mask_limits_alert_kinds() {
    let (env, c, _) = setup();
    add(&env, &c, entry(&env, 9, 0, 0));
    assert!(!valid(&env, &c, 9, 1, 2, 2_000_000, AlertKind::Debit));
    let mut bad = entry(&env, 9, 0, 0);
    bad.kind_mask = 4;
    assert_eq!(
        c.try_propose_key(&symbol_short!("GTBANK"), &bad),
        Err(Ok(Error::InvalidKindMask))
    );
    assert_eq!(
        c.try_propose_key(&symbol_short!("GTBANK"), &entry(&env, 9, 5, 5)),
        Err(Ok(Error::InvalidWindow))
    );
}

#[test]
fn rejects_a_duplicate_live_key() {
    let (env, c, _) = setup();
    add(&env, &c, entry(&env, 9, 0, 0));
    let pid = c.propose_key(&symbol_short!("GTBANK"), &entry(&env, 9, 0, 0));
    env.ledger().with_mut(|l| l.timestamp += TIMELOCK);
    assert_eq!(c.try_execute_key(&pid), Err(Ok(Error::DuplicateKey)));
}

#[test]
fn admin_transfer_needs_both_the_old_and_new_admin_to_sign() {
    let (env, c, admin) = setup();
    let next = Address::generate(&env);
    c.transfer_admin(&next);
    let signers: std::vec::Vec<Address> = env.auths().iter().map(|(a, _)| a.clone()).collect();
    assert!(signers.contains(&admin), "current admin signed");
    assert!(signers.contains(&next), "new admin signed");
    assert_eq!(c.admin().unwrap(), next);
}

#[test]
fn t13_a_cancelled_key_never_becomes_valid() {
    let (env, c, _) = setup();
    let pid = c.propose_key(&symbol_short!("GTBANK"), &entry(&env, 9, 0, 0));
    c.cancel_proposal(&pid);
    env.ledger().with_mut(|l| l.timestamp += TIMELOCK);
    assert_eq!(c.try_execute_key(&pid), Err(Ok(Error::UnknownProposal)));
    assert!(!valid(&env, &c, 9, 1, 2, 2_000_000, AlertKind::Credit));
    assert_eq!(c.try_cancel_proposal(&pid), Err(Ok(Error::UnknownProposal)));
}

#[test]
fn t13_only_the_admin_can_cancel() {
    let (env, c, _) = setup();
    let pid = c.propose_key(&symbol_short!("GTBANK"), &entry(&env, 9, 0, 0));
    env.set_auths(&[]);
    assert!(c.try_cancel_proposal(&pid).is_err());
}

#[test]
fn t13_a_pending_proposal_cannot_restore_a_revoked_key() {
    let (env, c, _) = setup();
    add(&env, &c, entry(&env, 9, 0, 0));
    let same_key = c.propose_key(&symbol_short!("GTBANK"), &entry(&env, 9, 0, 0));
    let other_key = c.propose_key(&symbol_short!("GTBANK"), &entry(&env, 10, 0, 0));
    c.revoke_key(&symbol_short!("GTBANK"), &h(&env, 9));
    env.ledger().with_mut(|l| l.timestamp += TIMELOCK);
    assert_eq!(
        c.try_execute_key(&same_key),
        Err(Ok(Error::ProposalSuperseded))
    );
    assert!(!valid(&env, &c, 9, 1, 2, 2_000_000, AlertKind::Credit));
    // The bank's replacement key isn't held up by revoking the old one.
    c.execute_key(&other_key);
    assert!(valid(&env, &c, 10, 1, 2, 2_000_000, AlertKind::Credit));
    // Bringing the revoked key back takes a new proposal and a full timelock.
    add(&env, &c, entry(&env, 9, 0, 0));
    assert!(valid(&env, &c, 9, 1, 2, 2_000_000, AlertKind::Credit));
}

#[test]
fn t13_changing_the_admin_voids_pending_proposals() {
    let (env, c, _) = setup();
    let pid = c.propose_key(&symbol_short!("GTBANK"), &entry(&env, 9, 0, 0));
    c.transfer_admin(&Address::generate(&env));
    env.ledger().with_mut(|l| l.timestamp += TIMELOCK);
    assert_eq!(c.try_execute_key(&pid), Err(Ok(Error::ProposalSuperseded)));
    add(&env, &c, entry(&env, 9, 0, 0));
}
