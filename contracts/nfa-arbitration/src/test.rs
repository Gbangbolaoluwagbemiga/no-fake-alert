//! Arbitration tests (T17, T18 and access control). The escrow side of every ruling is
//! tested in nfa-escrow, including an end-to-end dispute through this contract.
extern crate std;

use super::*;
use nfa_interface::Party;
use soroban_sdk::{
    contract, contractimpl,
    testutils::{Address as _, Ledger},
};

#[contracttype]
enum EK {
    Ruling(u64),
}

/// Records `apply_ruling` calls like the escrow would receive them.
#[contract]
pub struct MockEscrow;

#[contractimpl]
impl MockEscrow {
    pub fn apply_ruling(env: Env, deal_id: u64, winner: Party, arbiter: Option<Address>) {
        env.storage()
            .persistent()
            .set(&EK::Ruling(deal_id), &(winner, arbiter));
    }
    pub fn ruling(env: Env, deal_id: u64) -> Option<(Party, Option<Address>)> {
        env.storage().persistent().get(&EK::Ruling(deal_id))
    }
    pub fn open(env: Env, arb: Address, deal_id: u64, payer: Address, locker: Address, bond: bool) {
        NfaArbitrationClient::new(&env, &arb).open_dispute(&deal_id, &payer, &locker, &bond);
    }
    pub fn matched(env: Env, arb: Address, deal_id: u64) {
        NfaArbitrationClient::new(&env, &arb).bond_matched(&deal_id);
    }
    pub fn close(env: Env, arb: Address, deal_id: u64) {
        NfaArbitrationClient::new(&env, &arb).close_dispute(&deal_id, &CloseReason::LateCredit);
    }
}

const DAY: u64 = 86_400;

struct T {
    env: Env,
    arb: NfaArbitrationClient<'static>,
    escrow: MockEscrowClient<'static>,
    payer: Address,
    locker: Address,
}

fn setup(n_arbiters: usize) -> T {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().with_mut(|l| l.timestamp = 1_800_000_000);
    let admin = Address::generate(&env);
    let escrow_id = env.register(MockEscrow, ());
    let cfg = Config {
        admin,
        escrow: escrow_id.clone(),
        evidence_window: DAY,
        ruling_window: 2 * DAY,
    };
    let arb_id = env.register(NfaArbitration, (cfg,));
    let arb = NfaArbitrationClient::new(&env, &arb_id);
    for _ in 0..n_arbiters {
        arb.add_arbiter(&Address::generate(&env));
    }
    T {
        escrow: MockEscrowClient::new(&env, &escrow_id),
        arb,
        payer: Address::generate(&env),
        locker: Address::generate(&env),
        env,
    }
}

impl T {
    fn open(&self, deal: u64, bond: bool) {
        self.escrow
            .open(&self.arb.address, &deal, &self.payer, &self.locker, &bond);
    }
    fn advance(&self, s: u64) {
        self.env.ledger().with_mut(|l| l.timestamp += s);
    }
}

fn err<T: core::fmt::Debug, C: core::fmt::Debug>(
    r: Result<Result<T, C>, Result<Error, soroban_sdk::InvokeError>>,
) -> Error {
    match r {
        Err(Ok(e)) => e,
        other => panic!("expected a contract error, got {other:?}"),
    }
}

#[test]
fn only_escrow_opens_and_closes() {
    let t = setup(3);
    t.env.set_auths(&[]);
    assert!(t
        .arb
        .try_open_dispute(&1, &t.payer, &t.locker, &true)
        .is_err());
    t.env.mock_all_auths();
    t.open(1, true);
    t.env.set_auths(&[]);
    assert!(t
        .arb
        .try_close_dispute(&1, &CloseReason::LateCredit)
        .is_err());
    assert!(t.arb.try_bond_matched(&1).is_err());
}

#[test]
fn flag_waits_for_bond_then_assigns_arbiter() {
    let t = setup(3);
    t.open(7, true);
    let d = t.arb.dispute(&7);
    assert_eq!(d.arbiter, None);
    assert_eq!(t.arb.open_disputes().len(), 1);
    t.escrow.matched(&t.arb.address, &7);
    let d = t.arb.dispute(&7);
    let a = d.arbiter.clone().unwrap();
    assert!(t.arb.arbiters().contains(&a));
    assert_eq!(d.rule_by, t.env.ledger().timestamp() + 2 * DAY);
    t.arb.rule(&7, &Party::Payer);
    assert_eq!(t.escrow.ruling(&7), Some((Party::Payer, Some(a))));
    assert_eq!(t.arb.dispute(&7).state, DisputeState::PayerWon);
    assert_eq!(t.arb.open_disputes().len(), 0);
}

#[test]
fn only_assigned_arbiter_can_rule() {
    let t = setup(3);
    t.open(7, false);
    let a = t.arb.dispute(&7).arbiter.unwrap();
    let other = t.arb.arbiters().iter().find(|x| *x != a).unwrap();
    t.env.mock_auths(&[soroban_sdk::testutils::MockAuth {
        address: &other,
        invoke: &soroban_sdk::testutils::MockAuthInvoke {
            contract: &t.arb.address,
            fn_name: "rule",
            args: soroban_sdk::vec![
                &t.env,
                soroban_sdk::IntoVal::into_val(&7u64, &t.env),
                soroban_sdk::IntoVal::into_val(&Party::Locker, &t.env)
            ],
            sub_invokes: &[],
        },
    }]);
    assert!(t.arb.try_rule(&7, &Party::Locker).is_err());
    assert_eq!(t.escrow.ruling(&7), None);
}

#[test]
fn t17_payer_silent_defaults_to_locker() {
    let t = setup(3);
    t.open(7, true);
    assert_eq!(err(t.arb.try_default_ruling(&7)), Error::EvidenceWindowOpen);
    t.advance(DAY + 1);
    t.arb.default_ruling(&7);
    assert_eq!(t.escrow.ruling(&7), Some((Party::Locker, None)));
    assert_eq!(t.arb.dispute(&7).state, DisputeState::Defaulted);
}

#[test]
fn t17_no_default_once_bond_matched() {
    let t = setup(3);
    t.open(7, true);
    t.escrow.matched(&t.arb.address, &7);
    t.advance(DAY + 1);
    assert_eq!(err(t.arb.try_default_ruling(&7)), Error::BondMatched);
}

#[test]
fn escalation_assigns_immediately_and_has_no_default() {
    let t = setup(2);
    t.open(9, false);
    assert!(t.arb.dispute(&9).arbiter.is_some());
    t.advance(10 * DAY);
    assert_eq!(err(t.arb.try_default_ruling(&9)), Error::NoBondRequired);
}

#[test]
fn t18_missed_deadline_reassigns_to_someone_else() {
    let t = setup(4);
    t.open(7, false);
    let first = t.arb.dispute(&7).arbiter.unwrap();
    assert_eq!(err(t.arb.try_reassign(&7)), Error::DeadlineNotPassed);
    t.advance(2 * DAY + 1);
    t.arb.reassign(&7);
    let d = t.arb.dispute(&7);
    let second = d.arbiter.unwrap();
    assert_ne!(first, second);
    assert_eq!(d.reassignments, 1);
    assert_eq!(d.rule_by, t.env.ledger().timestamp() + 2 * DAY);
}

#[test]
fn parties_are_never_their_own_arbiter() {
    let t = setup(0);
    t.arb.add_arbiter(&t.payer);
    t.arb.add_arbiter(&t.locker);
    t.open(7, false);
    assert_eq!(t.arb.dispute(&7).arbiter, None);
    let neutral = Address::generate(&t.env);
    t.arb.add_arbiter(&neutral);
    t.arb.reassign(&7);
    assert_eq!(t.arb.dispute(&7).arbiter, Some(neutral));
}

#[test]
fn matching_bond_never_fails_for_lack_of_arbiters() {
    let t = setup(0);
    t.open(7, true);
    t.escrow.matched(&t.arb.address, &7);
    let d = t.arb.dispute(&7);
    assert!(d.bond_matched);
    assert_eq!(d.arbiter, None);
    // the payer is protected: no default win for the locker
    t.advance(DAY + 1);
    assert_eq!(err(t.arb.try_default_ruling(&7)), Error::BondMatched);
}

#[test]
fn late_credit_closes_without_ruling() {
    let t = setup(3);
    t.open(7, true);
    t.escrow.matched(&t.arb.address, &7);
    t.escrow.close(&t.arb.address, &7);
    assert_eq!(t.arb.dispute(&7).state, DisputeState::Closed);
    assert_eq!(t.escrow.ruling(&7), None);
    assert_eq!(err(t.arb.try_rule(&7, &Party::Payer)), Error::NotOpen);
    assert_eq!(t.arb.open_disputes().len(), 0);
}

#[test]
fn evidence_only_from_parties() {
    let t = setup(3);
    t.open(7, true);
    let h = BytesN::from_array(&t.env, &[9u8; 32]);
    t.arb.submit_evidence(&7, &t.payer, &h);
    t.arb.submit_evidence(&7, &t.locker, &h);
    assert_eq!(
        err(t
            .arb
            .try_submit_evidence(&7, &Address::generate(&t.env), &h)),
        Error::NotAParty
    );
    assert_eq!(t.arb.dispute(&7).evidence.len(), 2);
}

#[test]
fn arbiter_admin() {
    let t = setup(1);
    let a = t.arb.arbiters().get(0).unwrap();
    assert_eq!(err(t.arb.try_add_arbiter(&a)), Error::AlreadyArbiter);
    t.arb.remove_arbiter(&a);
    assert_eq!(err(t.arb.try_remove_arbiter(&a)), Error::NotArbiter);
    t.env.set_auths(&[]);
    assert!(t.arb.try_add_arbiter(&a).is_err());
}

#[test]
fn admin_transfer_needs_both_the_old_and_new_admin_to_sign() {
    let t = setup(0);
    let admin = t.arb.config().admin;
    let next = Address::generate(&t.env);
    t.arb.transfer_admin(&next);
    let signers: std::vec::Vec<Address> = t.env.auths().iter().map(|(a, _)| a.clone()).collect();
    assert!(signers.contains(&admin), "current admin signed");
    assert!(signers.contains(&next), "new admin signed");
    assert_eq!(t.arb.config().admin, next);
}
