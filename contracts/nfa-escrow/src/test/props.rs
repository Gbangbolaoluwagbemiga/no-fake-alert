//! State-machine property tests: random sequences of every escrow action, from any party,
//! at random times. After every step:
//! - funds are conserved (the escrow holds exactly what it owes to ads and open deals);
//! - a deal that reached a terminal state never leaves it (no double release, no release after refund);
//! - every transition is one the design allows;
//! - an alert that already settled a deal is never accepted again;
//! - no deal is refunded before its own `refund_after` (T54), and no admin config change
//!   alters the terms of a deal that is already open (T13).
use super::*;
use proptest::prelude::*;
use std::vec;

#[derive(Clone, Debug)]
enum Op {
    TakeBuy,
    TakeSell,
    Credit(u8),
    Debit(u8),
    Manual(u8),
    Advance(u16),
    Heartbeat,
    FlagTeller(u8),
    FlagLocker(u8),
    MatchBond(u8),
    Rule(u8, bool, bool),
    Finalize(u8),
    Escalate(u8),
    Refund(u8),
    Replay(u8),
    Withdraw(u16),
    Configure(u8),
}

fn op() -> impl Strategy<Value = Op> {
    prop_oneof![
        3 => Just(Op::TakeBuy),
        2 => Just(Op::TakeSell),
        3 => any::<u8>().prop_map(Op::Credit),
        3 => any::<u8>().prop_map(Op::Debit),
        1 => any::<u8>().prop_map(Op::Manual),
        // Long jumps cross the default and escalation windows; short ones land in the grace.
        4 => any::<u16>().prop_map(Op::Advance),
        3 => (0u16..2_500).prop_map(Op::Advance),
        2 => Just(Op::Heartbeat),
        2 => any::<u8>().prop_map(Op::FlagTeller),
        1 => any::<u8>().prop_map(Op::FlagLocker),
        2 => any::<u8>().prop_map(Op::MatchBond),
        2 => (any::<u8>(), any::<bool>(), any::<bool>()).prop_map(|(d, w, a)| Op::Rule(d, w, a)),
        2 => any::<u8>().prop_map(Op::Finalize),
        1 => any::<u8>().prop_map(Op::Escalate),
        2 => any::<u8>().prop_map(Op::Refund),
        2 => any::<u8>().prop_map(Op::Replay),
        1 => any::<u16>().prop_map(Op::Withdraw),
        1 => any::<u8>().prop_map(Op::Configure),
    ]
}

fn fuzz_cases() -> u32 {
    std::env::var("NFA_FUZZ_CASES")
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or(96)
}

fn terminal(s: DealState) -> bool {
    matches!(
        s,
        DealState::Released | DealState::Refunded | DealState::Resolved
    )
}

fn allowed(from: DealState, to: DealState) -> bool {
    use DealState::*;
    from == to
        || matches!(
            (from, to),
            (Funded, PaidClaimed)
                | (Funded, Released)
                | (Funded, Refunded)
                | (PaidClaimed, Released)
                | (PaidClaimed, Disputed)
                | (Disputed, Released)
                | (Disputed, Resolved)
        )
}

proptest! {
    // 96 sequences on every `cargo test`; deep runs set NFA_FUZZ_CASES (docs/SECURITY_REVIEW.md).
    #![proptest_config(ProptestConfig { cases: fuzz_cases(), ..ProptestConfig::default() })]

    #[test]
    fn escrow_state_machine_invariants(ops in proptest::collection::vec(op(), 1..40)) {
        let t = setup();
        let buy = t.buy_ad(true);
        let sell = t.sell_ad();
        let mut used: std::vec::Vec<PaymentFacts> = std::vec::Vec::new();
        let pick = |i: u8| -> Option<u64> {
            let n = t.escrow.deal_count();
            if n == 0 { None } else { Some(i as u64 % n) }
        };
        for o in ops {
            let before: std::vec::Vec<DealState> = (0..t.escrow.deal_count()).map(|i| t.state(i)).collect();
            let terms: std::vec::Vec<DealTerms> = (0..t.escrow.deal_count()).map(|i| t.escrow.get_deal(&i).terms).collect();
            match o {
                Op::TakeBuy => { let _ = t.escrow.try_take_ad(&buy, &t.buyer, &DEAL, &None); }
                Op::TakeSell => { let _ = t.escrow.try_take_ad(&sell, &t.buyer, &DEAL, &Some(user_recipient(&t.env))); }
                Op::Credit(i) => if let Some(d) = pick(i) {
                    let f = t.facts(d, AlertKind::Credit);
                    if t.release(d, &f).is_ok() { used.push(f); }
                },
                Op::Debit(i) => if let Some(d) = pick(i) {
                    let f = t.facts(d, AlertKind::Debit);
                    if t.claim(d, &f).is_ok() { used.push(f); }
                },
                Op::Manual(i) => if let Some(d) = pick(i) { let _ = t.escrow.try_release_manual(&d); },
                Op::Advance(s) => t.advance(s as u64 * 2),
                Op::Heartbeat => { let _ = t.escrow.try_heartbeat(&buy); }
                Op::FlagTeller(i) => if let Some(d) = pick(i) { let _ = t.escrow.try_flag_not_received(&d, &t.teller); },
                Op::FlagLocker(i) => if let Some(d) = pick(i) {
                    let locker = t.escrow.get_deal(&d).locker;
                    let _ = t.escrow.try_flag_not_received(&d, &locker);
                },
                Op::MatchBond(i) => if let Some(d) = pick(i) { let _ = t.escrow.try_match_bond(&d); },
                Op::Rule(i, payer_wins, with_arbiter) => if let Some(d) = pick(i) {
                    if t.state(d) == DealState::Disputed {
                        let w = if payer_wins { Party::Payer } else { Party::Locker };
                        let a = if with_arbiter { Some(Address::generate(&t.env)) } else { None };
                        t.arb.rule(&t.escrow.address, &d, &w, &a);
                    }
                },
                Op::Finalize(i) => if let Some(d) = pick(i) { let _ = t.escrow.try_finalize_default(&d); },
                Op::Escalate(i) => if let Some(d) = pick(i) { let _ = t.escrow.try_escalate_to_arbiter(&d); },
                Op::Refund(i) => if let Some(d) = pick(i) { let _ = t.escrow.try_refund_expired(&d); },
                Op::Replay(i) => if let (Some(d), false) = (pick(i), used.is_empty()) {
                    // an already-used alert, re-aimed at any deal with matching facts
                    let mut f = t.facts(d, used[i as usize % used.len()].kind);
                    f.nullifier = used[i as usize % used.len()].nullifier.clone();
                    let r = if f.kind == AlertKind::Credit { t.release(d, &f) } else { t.claim(d, &f) };
                    prop_assert!(r.is_err(), "reused alert accepted");
                },
                Op::Withdraw(a) => { let _ = t.escrow.try_withdraw_liquidity(&buy, &(a as i128 * USDC / 10)); }
                Op::Configure(k) => {
                    let mut c = t.escrow.config();
                    let k = k as u64 + 1;
                    c.window_teller = 600 * k;
                    c.window_classic = 900 * k;
                    c.auto_flag_after = 60 * k;
                    c.escalate_after = 1_200 * k;
                    c.pay_window = 300 * k;
                    c.refund_grace = 600 + 60 * k;
                    t.escrow.set_config(&c);
                }
            }
            t.assert_conserved();
            for (i, from) in before.iter().enumerate() {
                let to = t.state(i as u64);
                if terminal(*from) {
                    prop_assert_eq!(*from, to, "deal {} left terminal state", i);
                }
                prop_assert!(allowed(*from, to), "deal {}: {:?} -> {:?}", i, from, to);
                let d = t.escrow.get_deal(&(i as u64));
                prop_assert_eq!(&d.terms, &terms[i], "deal {}'s terms changed", i);
                if *from == DealState::Funded && to == DealState::Refunded {
                    prop_assert!(t.env.ledger().timestamp() > d.terms.refund_after, "deal {} refunded early", i);
                }
            }
            let ad = t.escrow.get_ad(&buy);
            prop_assert!(ad.liquidity >= 0 && ad.locked >= 0 && ad.bond_reserve >= 0);
        }
    }
}
