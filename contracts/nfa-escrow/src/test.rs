//! Escrow tests. Each threat-model row covered here is named `tNN_*` (docs/THREAT_MODEL.md).
//!
//! The state-machine tests use `MockVerifier`, which returns facts the test chose for a
//! given proof blob, because the debit circuit doesn't exist yet and real proofs are slow
//! to make per case. Everything else is real: the registry is the real nfa-registry, and
//! `real_testbank_proof_releases_deal` runs the real UltraHonk verifier on a real proof of
//! a DKIM-signed TESTBANK alert.
extern crate std;

use super::*;
use nfa_interface::{
    BindingMethod, CircuitInfo, EscrowClient, PaymentFacts, ProofSystem, VerifierError,
};
use nfa_registry::{KeyEntry, NfaRegistry, NfaRegistryClient};
use soroban_sdk::{
    contract, contractimpl, contracttype, symbol_short,
    testutils::{Address as _, Ledger, MockAuth, MockAuthInvoke},
    token::StellarAssetClient,
    IntoVal, String,
};

// ------------------------------------------------------------------ mocks

#[contracttype]
enum MockKey {
    Facts(BytesN<32>),
    Used(BytesN<32>),
}

/// Stands in for nfa-verifier: a proof "verifies" iff the test registered facts for it.
#[contract]
pub struct MockVerifier;

#[contractimpl]
impl MockVerifier {
    pub fn set_facts(env: Env, proof: Bytes, facts: PaymentFacts) {
        let k: BytesN<32> = env.crypto().sha256(&proof).into();
        env.storage().persistent().set(&MockKey::Facts(k), &facts);
    }
    pub fn verify(
        env: Env,
        _circuit_id: Symbol,
        proof: Bytes,
        _public_inputs: Vec<BytesN<32>>,
    ) -> Result<PaymentFacts, VerifierError> {
        let k: BytesN<32> = env.crypto().sha256(&proof).into();
        env.storage()
            .persistent()
            .get(&MockKey::Facts(k))
            .ok_or(VerifierError::InvalidProof)
    }
    pub fn consume_nullifier(
        env: Env,
        consumer: Address,
        nullifier: BytesN<32>,
    ) -> Result<(), VerifierError> {
        consumer.require_auth();
        if env
            .storage()
            .persistent()
            .has(&MockKey::Used(nullifier.clone()))
        {
            return Err(VerifierError::NullifierUsed);
        }
        env.storage()
            .persistent()
            .set(&MockKey::Used(nullifier), &true);
        Ok(())
    }
    pub fn is_nullifier_used(env: Env, nullifier: BytesN<32>) -> bool {
        env.storage().persistent().has(&MockKey::Used(nullifier))
    }
    pub fn circuit(_env: Env, _circuit_id: Symbol) -> Result<CircuitInfo, VerifierError> {
        Err(VerifierError::UnknownCircuit)
    }
}

#[contracttype]
enum ArbKey {
    Open(u64),
    Matched(u64),
    Closed(u64),
}

/// Stands in for nfa-arbitration: records calls and forwards rulings.
#[contract]
pub struct MockArb;

#[contractimpl]
impl MockArb {
    pub fn open_dispute(
        env: Env,
        deal_id: u64,
        _payer: Address,
        _locker: Address,
        payer_bond_required: bool,
    ) {
        env.storage()
            .persistent()
            .set(&ArbKey::Open(deal_id), &payer_bond_required);
    }
    pub fn bond_matched(env: Env, deal_id: u64) {
        env.storage()
            .persistent()
            .set(&ArbKey::Matched(deal_id), &true);
    }
    pub fn close_dispute(env: Env, deal_id: u64, reason: CloseReason) {
        env.storage()
            .persistent()
            .set(&ArbKey::Closed(deal_id), &reason);
    }
    pub fn rule(env: Env, escrow: Address, deal_id: u64, winner: Party, arbiter: Option<Address>) {
        EscrowClient::new(&env, &escrow).apply_ruling(&deal_id, &winner, &arbiter);
    }
    pub fn opened(env: Env, deal_id: u64) -> Option<bool> {
        env.storage().persistent().get(&ArbKey::Open(deal_id))
    }
    pub fn matched(env: Env, deal_id: u64) -> bool {
        env.storage().persistent().has(&ArbKey::Matched(deal_id))
    }
    pub fn closed(env: Env, deal_id: u64) -> Option<CloseReason> {
        env.storage().persistent().get(&ArbKey::Closed(deal_id))
    }
}

// ------------------------------------------------------------------ fixture

const T0: u64 = 1_797_340_000;
const USDC: i128 = 10_000_000; // 7 decimals
const RATE: i128 = 160_000; // kobo per USDC (N1,600)
const DEAL: i128 = 3_125 * USDC / 100; // 31.25 USDC = N50,000 base
const MIN_BOND: i128 = 2 * USDC;
const H: u64 = 3600;

struct T {
    env: Env,
    escrow: NfaEscrowClient<'static>,
    token: Address,
    tok: TokenClient<'static>,
    verifier: MockVerifierClient<'static>,
    arb: MockArbClient<'static>,
    merchant: Address,
    buyer: Address,
    teller: Address,
    key_hash: BytesN<32>,
    proof_seq: core::cell::Cell<u32>,
}

fn b32(env: &Env, n: u8) -> BytesN<32> {
    let mut a = [0u8; 32];
    a[31] = n;
    BytesN::from_array(env, &a)
}

fn zero(env: &Env) -> BytesN<32> {
    BytesN::from_array(env, &[0u8; 32])
}

fn bank() -> Symbol {
    symbol_short!("TESTBANK")
}

fn payer_bank() -> Symbol {
    symbol_short!("OPAY")
}

fn merchant_recipient(env: &Env) -> NairaRecipient {
    NairaRecipient {
        bank_id: bank(),
        email_hash: b32(env, 0xE1),
        last4: 3456,
        name_hash: b32(env, 0xA1),
    }
}

fn user_recipient(env: &Env) -> NairaRecipient {
    NairaRecipient {
        bank_id: bank(),
        email_hash: b32(env, 0xE2),
        last4: 7788,
        name_hash: b32(env, 0xA2),
    }
}

fn setup() -> T {
    let env = Env::default();
    env.mock_all_auths();
    env.cost_estimate().budget().reset_unlimited();
    env.ledger().with_mut(|l| l.timestamp = T0);
    let admin = Address::generate(&env);
    let sac = env.register_stellar_asset_contract_v2(admin.clone());
    let token = sac.address();
    let registry_id = env.register(NfaRegistry, (admin.clone(), 0u64));
    let registry = NfaRegistryClient::new(&env, &registry_id);
    let key_hash = b32(&env, 0x4B);
    let pid = registry.propose_key(
        &bank(),
        &KeyEntry {
            dkim_domain_hash: b32(&env, 0xD1),
            from_domain_hash: b32(&env, 0xD2),
            selector: String::from_str(&env, "nfa2026"),
            key_hash: key_hash.clone(),
            key_bits: 2048,
            binding: BindingMethod::ToAddress,
            valid_from: 0,
            valid_until: 0,
            kind_mask: 3,
            revoked: false,
        },
    );
    registry.execute_key(&pid);
    // A second bank that only sends debit alerts: the payer's bank in cross-bank tests.
    let pid = registry.propose_key(
        &payer_bank(),
        &KeyEntry {
            dkim_domain_hash: b32(&env, 0xD3),
            from_domain_hash: b32(&env, 0xD4),
            selector: String::from_str(&env, "nc2048"),
            key_hash: b32(&env, 0x4C),
            key_bits: 2048,
            binding: BindingMethod::BodyAccount,
            valid_from: 0,
            valid_until: 0,
            kind_mask: 2,
            revoked: false,
        },
    );
    registry.execute_key(&pid);
    let verifier_id = env.register(MockVerifier, ());
    let arb_id = env.register(MockArb, ());
    let mut assets = Vec::new(&env);
    assets.push_back(token.clone());
    let cfg = Config {
        admin: admin.clone(),
        registry: registry_id,
        verifier: verifier_id.clone(),
        arbitration: Some(arb_id.clone()),
        assets,
        window_teller: 2 * H,
        window_classic: 4 * H,
        auto_flag_after: H / 2,
        pay_window: H,
        refund_grace: H,
        escalate_after: 24 * H,
        min_bond: MIN_BOND,
        bond_bps: 500,
        arbiter_fee_bps: 1_000,
        max_deal: 10_000 * USDC,
        tiers: Vec::new(&env),
    };
    let escrow_id = env.register(NfaEscrow, (cfg,));
    let merchant = Address::generate(&env);
    let buyer = Address::generate(&env);
    let teller = Address::generate(&env);
    let mint = StellarAssetClient::new(&env, &token);
    mint.mint(&merchant, &(10_000 * USDC));
    mint.mint(&buyer, &(1_000 * USDC));
    T {
        escrow: NfaEscrowClient::new(&env, &escrow_id),
        tok: TokenClient::new(&env, &token),
        verifier: MockVerifierClient::new(&env, &verifier_id),
        arb: MockArbClient::new(&env, &arb_id),
        token,
        merchant,
        buyer,
        teller,
        key_hash,
        proof_seq: core::cell::Cell::new(0),
        env,
    }
}

impl T {
    fn advance(&self, secs: u64) {
        self.env.ledger().with_mut(|l| l.timestamp += secs);
    }
    fn now(&self) -> u64 {
        self.env.ledger().timestamp()
    }

    /// A buy-USDC ad (the merchant locks USDC, buyers pay naira), with liquidity and a bond reserve.
    fn buy_ad(&self, teller: bool) -> u32 {
        let signer = if teller {
            Some(self.teller.clone())
        } else {
            None
        };
        let id = self.escrow.create_ad(
            &self.merchant,
            &Side::BuyAsset,
            &self.token,
            &RATE,
            &USDC,
            &(500 * USDC),
            &merchant_recipient(&self.env),
            &signer,
        );
        self.escrow.deposit_liquidity(&id, &(1_000 * USDC));
        self.escrow.deposit_bond_reserve(&id, &(50 * USDC));
        id
    }

    /// A sell-USDC ad (the merchant pays naira for users' USDC).
    fn sell_ad(&self) -> u32 {
        self.escrow.create_ad(
            &self.merchant,
            &Side::SellAsset,
            &self.token,
            &RATE,
            &USDC,
            &(500 * USDC),
            &merchant_recipient(&self.env),
            &Some(self.teller.clone()),
        )
    }

    fn take(&self, ad: u32) -> u64 {
        self.escrow.take_ad(&ad, &self.buyer, &DEAL, &None)
    }

    /// Facts a perfect alert for `deal` would prove.
    fn facts(&self, deal_id: u64, kind: AlertKind) -> PaymentFacts {
        let d = self.escrow.get_deal(&deal_id);
        let n = self.proof_seq.get() + 1;
        self.proof_seq.set(n);
        let mut nul = [0x6Eu8; 32];
        nul[..4].copy_from_slice(&n.to_be_bytes());
        let (to_hash, account_last4, recipient_last4) = match kind {
            AlertKind::Credit => (d.recipient.email_hash.clone(), d.recipient.last4, 0),
            AlertKind::Debit => (zero(&self.env), 0, d.recipient.last4),
        };
        PaymentFacts {
            circuit_id: symbol_short!("tb"),
            bank_id: bank(),
            kind,
            binding: BindingMethod::ToAddress,
            key_hash: self.key_hash.clone(),
            dkim_domain_hash: b32(&self.env, 0xD1),
            from_domain_hash: b32(&self.env, 0xD2),
            to_hash,
            nullifier: BytesN::from_array(&self.env, &nul),
            amount_kobo: d.naira_kobo,
            reference: d.reference.clone(),
            account_last4,
            timestamp: self.now(),
            recipient_last4,
            recipient_name_hash: zero(&self.env),
            session_id_hash: zero(&self.env),
            sender_name_hash: zero(&self.env),
        }
    }

    /// Registers `facts` with the mock verifier and returns a proof blob that "proves" them.
    fn proof(&self, facts: &PaymentFacts) -> Bytes {
        let mut raw = [0u8; 40];
        raw[..32].copy_from_slice(&facts.nullifier.to_array());
        raw[32..36].copy_from_slice(&(facts.amount_kobo as u32).to_be_bytes());
        raw[36..40].copy_from_slice(&self.proof_seq.get().to_be_bytes());
        let p = Bytes::from_array(&self.env, &raw);
        self.verifier.set_facts(&p, facts);
        p
    }

    fn release(&self, deal_id: u64, facts: &PaymentFacts) -> Result<(), Error> {
        let p = self.proof(facts);
        match self.escrow.try_release_with_proof(
            &deal_id,
            &facts.circuit_id,
            &p,
            &Vec::new(&self.env),
        ) {
            Ok(Ok(())) => Ok(()),
            Err(Ok(e)) => Err(e),
            other => panic!("unexpected {other:?}"),
        }
    }

    fn claim(&self, deal_id: u64, facts: &PaymentFacts) -> Result<(), Error> {
        let p = self.proof(facts);
        match self
            .escrow
            .try_claim_paid(&deal_id, &facts.circuit_id, &p, &Vec::new(&self.env))
        {
            Ok(Ok(())) => Ok(()),
            Err(Ok(e)) => Err(e),
            other => panic!("unexpected {other:?}"),
        }
    }

    fn heartbeat(&self, ad: u32) {
        self.escrow.heartbeat(&ad);
    }

    fn state(&self, deal_id: u64) -> DealState {
        self.escrow.get_deal(&deal_id).state
    }

    /// Every token unit the escrow holds is owed to exactly one place (funds are conserved).
    fn assert_conserved(&self) {
        let mut owed: i128 = 0;
        for id in 0..self.escrow.ad_count() {
            let ad = self.escrow.get_ad(&id);
            owed += ad.liquidity + ad.bond_reserve;
        }
        for id in 0..self.escrow.deal_count() {
            let d = self.escrow.get_deal(&id);
            if matches!(
                d.state,
                DealState::Funded | DealState::PaidClaimed | DealState::Disputed
            ) {
                owed += d.amount + d.locker_bond + d.payer_bond;
            }
        }
        assert_eq!(
            self.tok.balance(&self.escrow.address),
            owed,
            "escrow balance != what it owes"
        );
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

// ------------------------------------------------------------------ happy paths

#[test]
fn credit_proof_releases_to_payer() {
    let t = setup();
    let ad = t.buy_ad(true);
    let deal = t.take(ad);
    let d = t.escrow.get_deal(&deal);
    assert_eq!(d.state, DealState::Funded);
    assert_eq!(d.locker, t.merchant);
    assert_eq!(d.payer, t.buyer);
    assert_eq!(d.protection_mode, ProtectionMode::Teller);
    assert_eq!(t.escrow.get_ad(&ad).liquidity, 1_000 * USDC - DEAL);
    let before = t.tok.balance(&t.buyer);
    t.advance(300);
    t.release(deal, &t.facts(deal, AlertKind::Credit)).unwrap();
    assert_eq!(t.state(deal), DealState::Released);
    assert_eq!(t.tok.balance(&t.buyer), before + DEAL);
    let rep = t.escrow.get_reputation(&t.merchant);
    assert_eq!(rep.verified_trades, 1);
    assert_eq!(rep.volume, DEAL);
    assert_eq!(rep.release_secs_total, 300);
    assert_eq!(t.escrow.get_ad(&ad).locked, 0);
    assert_eq!(
        t.escrow.open_deal_for_amount(&t.merchant, &d.naira_kobo),
        None
    );
    t.assert_conserved();
}

#[test]
fn deal_gets_unique_whole_naira_amount_and_reference() {
    let t = setup();
    let ad = t.buy_ad(false);
    let d = t.escrow.get_deal(&t.take(ad));
    let base = 5_000_000u64; // N50,000.00
    assert!(
        d.naira_kobo >= base + 100 && d.naira_kobo <= base + 99_900,
        "{}",
        d.naira_kobo
    );
    assert_eq!(d.naira_kobo % 100, 0);
    let r = d.reference.to_array();
    assert_eq!(r[0], 0);
    assert_eq!(&r[1..5], b"NFA-");
    assert!(r[5..11].iter().all(|c| REF_ALPHABET.contains(c)));
    assert!(r[11..].iter().all(|c| *c == 0));
    assert_eq!(
        t.escrow.open_deal_for_amount(&t.merchant, &d.naira_kobo),
        Some(0)
    );
}

#[test]
fn manual_release_by_locker() {
    let t = setup();
    let ad = t.buy_ad(false);
    let deal = t.take(ad);
    t.escrow.release_manual(&deal);
    assert_eq!(t.state(deal), DealState::Released);
    assert_eq!(t.escrow.get_reputation(&t.merchant).manual_releases, 1);
    t.assert_conserved();
}

#[test]
fn expired_deal_refunds_into_ad_liquidity() {
    let t = setup();
    let ad = t.buy_ad(false);
    let deal = t.take(ad);
    assert_eq!(err(t.escrow.try_refund_expired(&deal)), Error::NotExpired);
    t.advance(2 * H + 1);
    t.escrow.refund_expired(&deal);
    assert_eq!(t.state(deal), DealState::Refunded);
    assert_eq!(t.escrow.get_ad(&ad).liquidity, 1_000 * USDC);
    t.assert_conserved();
}

/// The bank's alert lands after `pay_by`: nobody can refund the deal from under the payer
/// during the grace, and the late credit proof still releases it.
#[test]
fn t54_late_alert_in_the_grace_still_releases_and_blocks_the_refund() {
    let t = setup();
    let ad = t.buy_ad(true);
    let deal = t.take(ad);
    let d = t.escrow.get_deal(&deal);
    assert_eq!(d.terms.refund_after, d.pay_by + H);
    t.advance(H + 1); // past pay_by
    assert_eq!(err(t.escrow.try_refund_expired(&deal)), Error::NotExpired);
    t.advance(H - 1); // the last second of the grace
    assert_eq!(err(t.escrow.try_refund_expired(&deal)), Error::NotExpired);
    t.release(deal, &t.facts(deal, AlertKind::Credit)).unwrap();
    assert_eq!(t.state(deal), DealState::Released);
    t.assert_conserved();
}

/// A payer with a debit alert can claim in the grace too, and a claim ends the refund path.
#[test]
fn t54_debit_claim_in_the_grace_blocks_the_refund_for_good() {
    let t = setup();
    let ad = t.buy_ad(true);
    let deal = t.take(ad);
    t.advance(H + 1);
    t.claim(deal, &t.facts(deal, AlertKind::Debit)).unwrap();
    t.advance(5 * H);
    assert_eq!(err(t.escrow.try_refund_expired(&deal)), Error::WrongState);
    t.assert_conserved();
}

/// The admin can change the windows for new deals, never for deals already open.
#[test]
fn t13_config_change_cannot_move_an_open_deals_windows() {
    let t = setup();
    let ad = t.buy_ad(false); // Classic: default after window_classic
    let deal = t.take(ad);
    let terms = t.escrow.get_deal(&deal).terms;
    let mut c = t.escrow.config();
    c.window_teller = 7 * 24 * H;
    c.window_classic = 7 * 24 * H;
    c.escalate_after = 14 * 24 * H;
    c.refund_grace = 600;
    c.pay_window = 300;
    t.escrow.set_config(&c);
    assert_eq!(t.escrow.get_deal(&deal).terms, terms);
    t.advance(H + 601);
    assert_eq!(err(t.escrow.try_refund_expired(&deal)), Error::NotExpired);
    t.claim(deal, &t.facts(deal, AlertKind::Debit)).unwrap();
    t.advance(4 * H - 1);
    assert_eq!(
        err(t.escrow.try_finalize_default(&deal)),
        Error::DefaultWindowOpen
    );
    t.advance(1);
    t.escrow.finalize_default(&deal);
    assert_eq!(t.state(deal), DealState::Released);
    // A new deal gets the new windows.
    let next = t.escrow.get_deal(&t.take(ad));
    assert_eq!(next.terms.default_window, 7 * 24 * H);
    t.assert_conserved();
}

/// The payer pays the offset, so a small deal must not carry a large one.
#[test]
fn unique_offset_scales_with_the_deal() {
    let t = setup();
    let ad = t.buy_ad(true);
    let ad_facts = t.escrow.get_ad(&ad);
    let amount = ad_facts.min_amount;
    let base = (amount * ad_facts.rate_kobo / USDC) as u64;
    let cap = (base / 100 / 50).clamp(99, 999) * 100;
    for _ in 0..20 {
        let id = t.escrow.take_ad(&ad, &t.buyer, &amount, &None);
        let paid = t.escrow.get_deal(&id).naira_kobo;
        assert!(paid > base && paid <= base + cap, "{paid} vs {base}+{cap}");
    }
    assert!(
        cap < 99_900,
        "this ad's minimum must exercise the scaled range"
    );
}

#[test]
fn take_ad_rejects_bad_requests() {
    let t = setup();
    let ad = t.buy_ad(false);
    assert_eq!(
        err(t.escrow.try_take_ad(&ad, &t.merchant, &DEAL, &None)),
        Error::SelfTrade
    );
    assert_eq!(
        err(t.escrow.try_take_ad(&ad, &t.buyer, &(USDC / 2), &None)),
        Error::AmountOutOfRange
    );
    assert_eq!(
        err(t.escrow.try_take_ad(&ad, &t.buyer, &(501 * USDC), &None)),
        Error::AmountOutOfRange
    );
    t.escrow.set_ad_active(&ad, &false);
    assert_eq!(
        err(t.escrow.try_take_ad(&ad, &t.buyer, &DEAL, &None)),
        Error::AdInactive
    );
    let sell = t.sell_ad();
    assert_eq!(
        err(t.escrow.try_take_ad(&sell, &t.buyer, &DEAL, &None)),
        Error::RecipientRequired
    );
}

// ------------------------------------------------------------------ threat model

#[test]
fn t07_same_alert_cannot_release_two_deals() {
    let t = setup();
    let ad = t.buy_ad(true);
    let a = t.take(ad);
    let b = t.take(ad);
    let fa = t.facts(a, AlertKind::Credit);
    t.release(a, &fa).unwrap();
    let mut fb = t.facts(b, AlertKind::Credit);
    fb.nullifier = fa.nullifier.clone();
    assert_eq!(t.release(b, &fb), Err(Error::AlertAlreadyUsed));
    assert!(t.escrow.is_nullifier_used(&fa.nullifier));
}

#[test]
fn t08_alert_dated_before_deal_rejected() {
    let t = setup();
    let ad = t.buy_ad(true);
    let deal = t.take(ad);
    let mut f = t.facts(deal, AlertKind::Credit);
    f.timestamp = T0 - 1;
    assert_eq!(t.release(deal, &f), Err(Error::AlertBeforeDeal));
}

#[test]
fn t09_wrong_or_partial_amount_rejected() {
    let t = setup();
    let ad = t.buy_ad(true);
    let deal = t.take(ad);
    let mut f = t.facts(deal, AlertKind::Credit);
    f.amount_kobo -= 100;
    assert_eq!(t.release(deal, &f), Err(Error::WrongAmount));
    let mut f = t.facts(deal, AlertKind::Credit);
    f.amount_kobo /= 2;
    assert_eq!(t.release(deal, &f), Err(Error::WrongAmount));
    assert_eq!(t.state(deal), DealState::Funded);
}

#[test]
fn t10_credit_to_other_account_rejected() {
    let t = setup();
    let ad = t.buy_ad(true);
    let deal = t.take(ad);
    let mut f = t.facts(deal, AlertKind::Credit);
    f.account_last4 = 9999;
    assert_eq!(t.release(deal, &f), Err(Error::WrongRecipient));
}

#[test]
fn t11_release_pays_stored_payer_whoever_submits() {
    let t = setup();
    let ad = t.buy_ad(true);
    let deal = t.take(ad);
    let front_runner = Address::generate(&t.env);
    let f = t.facts(deal, AlertKind::Credit);
    let p = t.proof(&f);
    // Only the deal id is chosen by the caller; there is no recipient argument to swap.
    let before = t.tok.balance(&t.buyer);
    t.env.mock_all_auths_allowing_non_root_auth();
    t.escrow
        .release_with_proof(&deal, &f.circuit_id, &p, &Vec::new(&t.env));
    assert_eq!(t.tok.balance(&t.buyer), before + DEAL);
    assert_eq!(t.tok.balance(&front_runner), 0);
}

#[test]
fn t12_key_outside_validity_window_rejected() {
    let t = setup();
    let ad = t.buy_ad(true);
    let deal = t.take(ad);
    let mut f = t.facts(deal, AlertKind::Credit);
    f.key_hash = b32(&t.env, 0x77); // a rotated-out / never-registered key
    assert_eq!(t.release(deal, &f), Err(Error::KeyNotValid));
}

#[test]
fn t06_t27_unpinned_domains_rejected() {
    let t = setup();
    let ad = t.buy_ad(true);
    let deal = t.take(ad);
    let mut f = t.facts(deal, AlertKind::Credit);
    f.dkim_domain_hash = b32(&t.env, 0x5E); // e.g. a shared-provider d= like amazonses.com
    assert_eq!(t.release(deal, &f), Err(Error::KeyNotValid));
    let mut f = t.facts(deal, AlertKind::Credit);
    f.from_domain_hash = b32(&t.env, 0x5F); // marketing From: domain
    assert_eq!(t.release(deal, &f), Err(Error::KeyNotValid));
}

#[test]
fn t03_rejected_proof_releases_nothing() {
    let t = setup();
    let ad = t.buy_ad(true);
    let deal = t.take(ad);
    let junk = Bytes::from_array(&t.env, &[1, 2, 3]);
    assert_eq!(
        err(t
            .escrow
            .try_release_with_proof(&deal, &symbol_short!("tb"), &junk, &Vec::new(&t.env))),
        Error::ProofRejected
    );
    assert_eq!(t.state(deal), DealState::Funded);
}

#[test]
fn wrong_reference_rejected_but_missing_reference_accepted() {
    let t = setup();
    let ad = t.buy_ad(true);
    let deal = t.take(ad);
    let mut f = t.facts(deal, AlertKind::Credit);
    let mut r = f.reference.to_array();
    r[10] = if r[10] == b'A' { b'B' } else { b'A' };
    f.reference = BytesN::from_array(&t.env, &r);
    assert_eq!(t.release(deal, &f), Err(Error::WrongReference));
    // T26: banks truncate narrations; the unique amount is the primary match.
    let mut f = t.facts(deal, AlertKind::Credit);
    f.reference = zero(&t.env);
    t.release(deal, &f).unwrap();
}

#[test]
fn debit_proof_cannot_release_and_credit_cannot_claim() {
    let t = setup();
    let ad = t.buy_ad(true);
    let deal = t.take(ad);
    assert_eq!(
        t.release(deal, &t.facts(deal, AlertKind::Debit)),
        Err(Error::WrongKind)
    );
    assert_eq!(
        t.claim(deal, &t.facts(deal, AlertKind::Credit)),
        Err(Error::WrongKind)
    );
}

#[test]
fn t14_locker_stalls_after_debit_claim_classic_default() {
    let t = setup();
    let ad = t.buy_ad(false);
    let deal = t.take(ad);
    t.advance(600);
    t.claim(deal, &t.facts(deal, AlertKind::Debit)).unwrap();
    assert_eq!(t.state(deal), DealState::PaidClaimed);
    t.advance(4 * H - 1);
    assert_eq!(
        err(t.escrow.try_finalize_default(&deal)),
        Error::DefaultWindowOpen
    );
    t.advance(1);
    let before = t.tok.balance(&t.buyer);
    t.escrow.finalize_default(&deal);
    assert_eq!(t.tok.balance(&t.buyer), before + DEAL);
    assert_eq!(t.state(deal), DealState::Released);
    t.assert_conserved();
}

#[test]
fn t14_t25_teller_mode_default_needs_live_teller() {
    let t = setup();
    let ad = t.buy_ad(true);
    let deal = t.take(ad);
    t.claim(deal, &t.facts(deal, AlertKind::Debit)).unwrap();
    let claimed = t.now();
    t.advance(10 * 60);
    t.heartbeat(ad); // Teller alive, but before the auto-flag deadline: not enough
    t.advance(2 * H);
    assert!(!t.escrow.can_finalize_default(&deal));
    assert_eq!(
        err(t.escrow.try_finalize_default(&deal)),
        Error::DefaultWindowOpen
    );
    t.heartbeat(ad); // alive after claimed + auto_flag_after and it didn't flag
    assert!(t.escrow.teller_last_seen(&t.merchant) >= claimed + H / 2);
    t.escrow.finalize_default(&deal);
    assert_eq!(t.state(deal), DealState::Released);
}

#[test]
fn t15_t25_teller_auto_flag_takes_bond_from_reserve() {
    let t = setup();
    let ad = t.buy_ad(true);
    let deal = t.take(ad);
    t.claim(deal, &t.facts(deal, AlertKind::Debit)).unwrap();
    t.advance(H / 2);
    t.escrow.flag_not_received(&deal, &t.teller);
    let d = t.escrow.get_deal(&deal);
    assert_eq!(d.state, DealState::Disputed);
    assert_eq!(d.locker_bond, MIN_BOND); // 5% of 31.25 < 2 USDC minimum
    assert_eq!(t.escrow.get_ad(&ad).bond_reserve, 50 * USDC - MIN_BOND);
    assert_eq!(t.arb.opened(&deal), Some(true));
    // the payer can't default out of a dispute
    t.advance(5 * H);
    assert_eq!(err(t.escrow.try_finalize_default(&deal)), Error::WrongState);
    t.assert_conserved();
}

#[test]
fn t15_classic_flag_bond_comes_from_locker_wallet() {
    let t = setup();
    let ad = t.buy_ad(false);
    let deal = t.take(ad);
    t.claim(deal, &t.facts(deal, AlertKind::Debit)).unwrap();
    let before = t.tok.balance(&t.merchant);
    t.escrow.flag_not_received(&deal, &t.merchant);
    assert_eq!(t.tok.balance(&t.merchant), before - MIN_BOND);
    assert_eq!(t.escrow.get_ad(&ad).bond_reserve, 50 * USDC);
    t.assert_conserved();
}

#[test]
fn flag_only_by_locker_or_its_teller() {
    let t = setup();
    let ad = t.buy_ad(false); // Classic: Teller key has no power here
    let deal = t.take(ad);
    t.claim(deal, &t.facts(deal, AlertKind::Debit)).unwrap();
    assert_eq!(
        err(t.escrow.try_flag_not_received(&deal, &t.teller)),
        Error::NotAuthorizedToFlag
    );
    assert_eq!(
        err(t.escrow.try_flag_not_received(&deal, &t.buyer)),
        Error::NotAuthorizedToFlag
    );
}

#[test]
fn t16_griefing_flag_loses_bond_and_reputation() {
    let t = setup();
    let ad = t.buy_ad(true);
    let deal = t.take(ad);
    t.claim(deal, &t.facts(deal, AlertKind::Debit)).unwrap();
    t.escrow.flag_not_received(&deal, &t.teller);
    t.escrow.match_bond(&deal);
    assert!(t.arb.matched(&deal));
    let arbiter = Address::generate(&t.env);
    let before = t.tok.balance(&t.buyer);
    t.arb.rule(
        &t.escrow.address,
        &deal,
        &Party::Payer,
        &Some(arbiter.clone()),
    );
    let fee = MIN_BOND / 10;
    // principal + own bond back + the locker's bond minus the arbiter's fee
    assert_eq!(
        t.tok.balance(&t.buyer),
        before + DEAL + MIN_BOND + MIN_BOND - fee
    );
    assert_eq!(t.tok.balance(&arbiter), fee);
    assert_eq!(t.state(deal), DealState::Resolved);
    let rep = t.escrow.get_reputation(&t.merchant);
    assert_eq!((rep.disputes, rep.disputes_lost), (1, 1));
    t.assert_conserved();
}

#[test]
fn t15_arbiter_rules_for_locker_on_reversal() {
    let t = setup();
    let ad = t.buy_ad(true);
    let deal = t.take(ad);
    t.claim(deal, &t.facts(deal, AlertKind::Debit)).unwrap();
    t.escrow.flag_not_received(&deal, &t.teller);
    t.escrow.match_bond(&deal);
    let arbiter = Address::generate(&t.env);
    let buyer_before = t.tok.balance(&t.buyer);
    t.arb.rule(
        &t.escrow.address,
        &deal,
        &Party::Locker,
        &Some(arbiter.clone()),
    );
    let fee = MIN_BOND / 10;
    let a = t.escrow.get_ad(&ad);
    assert_eq!(a.liquidity, 1_000 * USDC);
    assert_eq!(a.bond_reserve, 50 * USDC + MIN_BOND - fee);
    assert_eq!(t.tok.balance(&t.buyer), buyer_before);
    assert_eq!(t.escrow.get_reputation(&t.merchant).disputes_lost, 0);
    t.assert_conserved();
}

#[test]
fn t17_unanswered_dispute_defaults_to_locker_without_fee() {
    let t = setup();
    let ad = t.buy_ad(true);
    let deal = t.take(ad);
    t.claim(deal, &t.facts(deal, AlertKind::Debit)).unwrap();
    t.escrow.flag_not_received(&deal, &t.teller);
    // payer never matches; arbitration issues the default ruling (no arbiter, no fee)
    t.arb.rule(&t.escrow.address, &deal, &Party::Locker, &None);
    let a = t.escrow.get_ad(&ad);
    assert_eq!(a.bond_reserve, 50 * USDC);
    assert_eq!(a.liquidity, 1_000 * USDC);
    t.assert_conserved();
}

#[test]
fn apply_ruling_only_from_arbitration() {
    let t = setup();
    let ad = t.buy_ad(true);
    let deal = t.take(ad);
    t.claim(deal, &t.facts(deal, AlertKind::Debit)).unwrap();
    t.escrow.flag_not_received(&deal, &t.teller);
    t.env.set_auths(&[]);
    assert!(t
        .escrow
        .try_apply_ruling(&deal, &Party::Payer, &None)
        .is_err());
    assert_eq!(t.state(deal), DealState::Disputed);
}

#[test]
fn match_bond_twice_rejected() {
    let t = setup();
    let ad = t.buy_ad(true);
    let deal = t.take(ad);
    t.claim(deal, &t.facts(deal, AlertKind::Debit)).unwrap();
    t.escrow.flag_not_received(&deal, &t.teller);
    t.escrow.match_bond(&deal);
    assert_eq!(
        err(t.escrow.try_match_bond(&deal)),
        Error::BondAlreadyMatched
    );
}

#[test]
fn t23_cannot_withdraw_locked_liquidity() {
    let t = setup();
    let ad = t.buy_ad(true);
    t.take(ad);
    let free = 1_000 * USDC - DEAL;
    assert_eq!(
        err(t.escrow.try_withdraw_liquidity(&ad, &(free + 1))),
        Error::InsufficientLiquidity
    );
    t.escrow.withdraw_liquidity(&ad, &free);
    assert_eq!(t.escrow.get_ad(&ad).liquidity, 0);
    t.assert_conserved();
}

#[test]
fn t24_no_double_finalisation() {
    let t = setup();
    let ad = t.buy_ad(true);
    let deal = t.take(ad);
    t.release(deal, &t.facts(deal, AlertKind::Credit)).unwrap();
    assert_eq!(
        t.release(deal, &t.facts(deal, AlertKind::Credit)),
        Err(Error::WrongState)
    );
    assert_eq!(err(t.escrow.try_release_manual(&deal)), Error::WrongState);
    assert_eq!(err(t.escrow.try_finalize_default(&deal)), Error::WrongState);
    t.advance(3 * H);
    assert_eq!(err(t.escrow.try_refund_expired(&deal)), Error::WrongState);
    t.assert_conserved();
}

#[test]
fn no_release_after_refund() {
    let t = setup();
    let ad = t.buy_ad(true);
    let deal = t.take(ad);
    t.advance(2 * H + 1);
    t.escrow.refund_expired(&deal);
    assert_eq!(
        t.release(deal, &t.facts(deal, AlertKind::Credit)),
        Err(Error::WrongState)
    );
    assert_eq!(
        t.claim(deal, &t.facts(deal, AlertKind::Debit)),
        Err(Error::WrongState)
    );
}

#[test]
fn t28_offline_merchant_buyer_escalates_after_24h() {
    let t = setup();
    let ad = t.buy_ad(true);
    let deal = t.take(ad);
    t.claim(deal, &t.facts(deal, AlertKind::Debit)).unwrap();
    // Teller never sends a heartbeat: no default win for the buyer...
    t.advance(23 * H);
    assert_eq!(
        err(t.escrow.try_finalize_default(&deal)),
        Error::DefaultWindowOpen
    );
    assert_eq!(
        err(t.escrow.try_escalate_to_arbiter(&deal)),
        Error::EscalationTooEarly
    );
    // ...but after 24h anyone can send it to an arbiter, with no bonds.
    t.advance(H);
    t.escrow.escalate_to_arbiter(&deal);
    let d = t.escrow.get_deal(&deal);
    assert_eq!(d.state, DealState::Disputed);
    assert_eq!((d.locker_bond, d.payer_bond), (0, 0));
    assert_eq!(t.arb.opened(&deal), Some(false));
    t.arb.rule(
        &t.escrow.address,
        &deal,
        &Party::Payer,
        &Some(Address::generate(&t.env)),
    );
    assert_eq!(t.state(deal), DealState::Resolved);
    t.assert_conserved();
}

#[test]
fn t35_escalation_refused_when_default_available() {
    let t = setup();
    let ad = t.buy_ad(false);
    let deal = t.take(ad);
    t.claim(deal, &t.facts(deal, AlertKind::Debit)).unwrap();
    t.advance(24 * H);
    assert_eq!(
        err(t.escrow.try_escalate_to_arbiter(&deal)),
        Error::DefaultAlreadyAvailable
    );
    // and the locker can't flag once the default is available either
    assert_eq!(
        err(t.escrow.try_flag_not_received(&deal, &t.merchant)),
        Error::DefaultAlreadyAvailable
    );
    t.escrow.finalize_default(&deal);
}

#[test]
fn t28_switching_teller_off_does_not_change_open_deals() {
    let t = setup();
    let ad = t.buy_ad(true);
    let deal = t.take(ad);
    t.escrow.set_teller_signer(&ad, &None);
    assert_eq!(
        t.escrow.get_deal(&deal).protection_mode,
        ProtectionMode::Teller
    );
    assert_eq!(
        t.escrow.get_deal(&t.take(ad)).protection_mode,
        ProtectionMode::Classic
    );
}

#[test]
fn t29_t37_late_credit_resolves_dispute_and_returns_bonds() {
    let t = setup();
    let ad = t.buy_ad(true);
    let deal = t.take(ad);
    t.claim(deal, &t.facts(deal, AlertKind::Debit)).unwrap();
    t.advance(H / 2);
    t.escrow.flag_not_received(&deal, &t.teller);
    t.escrow.match_bond(&deal);
    let before = t.tok.balance(&t.buyer);
    t.advance(H);
    t.release(deal, &t.facts(deal, AlertKind::Credit)).unwrap();
    assert_eq!(t.state(deal), DealState::Released);
    assert_eq!(t.tok.balance(&t.buyer), before + DEAL + MIN_BOND);
    assert_eq!(t.escrow.get_ad(&ad).bond_reserve, 50 * USDC);
    assert_eq!(t.arb.closed(&deal), Some(CloseReason::LateCredit));
    t.assert_conserved();
}

#[test]
fn t30_self_transfer_credit_to_other_address_rejected() {
    let t = setup();
    let ad = t.buy_ad(true);
    let deal = t.take(ad);
    let mut f = t.facts(deal, AlertKind::Credit);
    f.to_hash = b32(&t.env, 0xBB); // the buyer's own inbox
    f.account_last4 = 0; // and a template that doesn't print the account
    assert_eq!(t.release(deal, &f), Err(Error::WrongRecipient));
}

#[test]
fn t30_recipient_without_alert_email_cannot_use_to_address_proofs() {
    let t = setup();
    let sell = t.sell_ad();
    let mut r = user_recipient(&t.env);
    r.email_hash = zero(&t.env);
    let deal = t.escrow.take_ad(&sell, &t.buyer, &DEAL, &Some(r));
    let mut f = t.facts(deal, AlertKind::Credit);
    f.to_hash = zero(&t.env);
    assert_eq!(t.release(deal, &f), Err(Error::RecipientNotBound));
}

#[test]
fn t31_debit_to_other_recipient_rejected() {
    let t = setup();
    let ad = t.buy_ad(true);
    let deal = t.take(ad);
    let mut f = t.facts(deal, AlertKind::Debit);
    f.recipient_last4 = 1111; // a friend's account
    assert_eq!(t.claim(deal, &f), Err(Error::WrongRecipient));
    let mut f = t.facts(deal, AlertKind::Debit);
    f.recipient_last4 = 0; // a bank whose debit alert shows no recipient
    assert_eq!(t.claim(deal, &f), Err(Error::RecipientNotBound));
    let mut f = t.facts(deal, AlertKind::Debit);
    f.recipient_last4 = 0;
    f.recipient_name_hash = b32(&t.env, 0xA1); // bound by name instead
    t.claim(deal, &f).unwrap();
}

/// A debit alert from the payer's own bank (an Opay customer paying a TestBank account).
fn cross_bank_debit(t: &T, deal: u64) -> PaymentFacts {
    let mut f = t.facts(deal, AlertKind::Debit);
    f.bank_id = payer_bank();
    f.binding = BindingMethod::BodyAccount;
    f.key_hash = b32(&t.env, 0x4C);
    f.dkim_domain_hash = b32(&t.env, 0xD3);
    f.from_domain_hash = b32(&t.env, 0xD4);
    f.recipient_name_hash = t.escrow.get_deal(&deal).recipient.name_hash;
    f
}

#[test]
fn t31_cross_bank_debit_with_digits_and_name_accepted() {
    let t = setup();
    let ad = t.buy_ad(true);
    let deal = t.take(ad);
    t.claim(deal, &cross_bank_debit(&t, deal)).unwrap();
    assert_eq!(t.state(deal), DealState::PaidClaimed);
}

#[test]
fn t31_cross_bank_debit_needs_both_digits_and_name() {
    let t = setup();
    let ad = t.buy_ad(true);
    let deal = t.take(ad);
    // digits only: any bank has an account ending in the same 4 digits
    let mut f = cross_bank_debit(&t, deal);
    f.recipient_name_hash = zero(&t.env);
    assert_eq!(t.claim(deal, &f), Err(Error::RecipientNotBound));
    // name only
    let mut f = cross_bank_debit(&t, deal);
    f.recipient_last4 = 0;
    assert_eq!(t.claim(deal, &f), Err(Error::RecipientNotBound));
    // right digits, a friend's name
    let mut f = cross_bank_debit(&t, deal);
    f.recipient_name_hash = b32(&t.env, 0xF1);
    assert_eq!(t.claim(deal, &f), Err(Error::WrongRecipient));
    // right name, a friend's account at another bank
    let mut f = cross_bank_debit(&t, deal);
    f.recipient_last4 = 1111;
    assert_eq!(t.claim(deal, &f), Err(Error::WrongRecipient));
    assert_eq!(t.state(deal), DealState::Funded);
}

#[test]
fn t6_cross_bank_credit_rejected() {
    // A credit alert must come from the recipient's own bank.
    let t = setup();
    let ad = t.buy_ad(true);
    let deal = t.take(ad);
    let mut f = cross_bank_debit(&t, deal);
    f.kind = AlertKind::Credit;
    assert_eq!(t.release(deal, &f), Err(Error::WrongBank));
}

#[test]
fn t6_cross_bank_debit_needs_that_banks_key() {
    // The payer's bank key is checked in the registry under the payer's bank.
    let t = setup();
    let ad = t.buy_ad(true);
    let deal = t.take(ad);
    let mut f = cross_bank_debit(&t, deal);
    f.key_hash = t.key_hash.clone(); // TestBank's key, claimed as Opay's
    assert_eq!(t.claim(deal, &f), Err(Error::KeyNotValid));
    let mut f = cross_bank_debit(&t, deal);
    f.bank_id = symbol_short!("NOBANK");
    assert_eq!(t.claim(deal, &f), Err(Error::KeyNotValid));
}

#[test]
fn t32_teller_key_cannot_release_or_withdraw() {
    let t = setup();
    let ad = t.buy_ad(true);
    let deal = t.take(ad);
    let only_teller = |fn_name: &'static str, args: Vec<soroban_sdk::Val>| {
        t.env.mock_auths(&[MockAuth {
            address: &t.teller,
            invoke: &MockAuthInvoke {
                contract: &t.escrow.address,
                fn_name,
                args,
                sub_invokes: &[],
            },
        }]);
    };
    only_teller("release_manual", (deal,).into_val(&t.env));
    assert!(t.escrow.try_release_manual(&deal).is_err());
    only_teller("withdraw_liquidity", (ad, USDC).into_val(&t.env));
    assert!(t.escrow.try_withdraw_liquidity(&ad, &USDC).is_err());
    only_teller("withdraw_bond_reserve", (ad, USDC).into_val(&t.env));
    assert!(t.escrow.try_withdraw_bond_reserve(&ad, &USDC).is_err());
    only_teller("set_ad_active", (ad, false).into_val(&t.env));
    assert!(t.escrow.try_set_ad_active(&ad, &false).is_err());
    // what it can do: heartbeat
    only_teller("heartbeat", (ad,).into_val(&t.env));
    t.escrow.heartbeat(&ad);
    assert_eq!(t.state(deal), DealState::Funded);
}

#[test]
fn t33_heartbeat_requires_teller_signer() {
    let t = setup();
    let ad = t.buy_ad(true);
    let classic = t.buy_ad(false);
    let stranger = Address::generate(&t.env);
    t.env.mock_auths(&[MockAuth {
        address: &stranger,
        invoke: &MockAuthInvoke {
            contract: &t.escrow.address,
            fn_name: "heartbeat",
            args: (ad,).into_val(&t.env),
            sub_invokes: &[],
        },
    }]);
    assert!(t.escrow.try_heartbeat(&ad).is_err());
    assert_eq!(t.escrow.teller_last_seen(&t.merchant), 0);
    t.env.mock_all_auths();
    assert_eq!(
        err(t.escrow.try_heartbeat(&classic)),
        Error::NotTellerSigner
    );
}

#[test]
fn t34_sell_deal_binds_the_users_account_not_the_ads() {
    let t = setup();
    let sell = t.sell_ad();
    let user_before = t.tok.balance(&t.buyer);
    let deal = t
        .escrow
        .take_ad(&sell, &t.buyer, &DEAL, &Some(user_recipient(&t.env)));
    let d = t.escrow.get_deal(&deal);
    assert_eq!(
        (d.locker.clone(), d.payer.clone()),
        (t.buyer.clone(), t.merchant.clone())
    );
    assert_eq!(d.protection_mode, ProtectionMode::Classic);
    assert_eq!(t.tok.balance(&t.buyer), user_before - DEAL);
    // a credit to the merchant's own account proves nothing here
    let mut f = t.facts(deal, AlertKind::Credit);
    f.to_hash = merchant_recipient(&t.env).email_hash;
    f.account_last4 = merchant_recipient(&t.env).last4;
    assert_eq!(t.release(deal, &f), Err(Error::WrongRecipient));
    let merchant_before = t.tok.balance(&t.merchant);
    t.release(deal, &t.facts(deal, AlertKind::Credit)).unwrap();
    assert_eq!(t.tok.balance(&t.merchant), merchant_before + DEAL);
    t.assert_conserved();
}

#[test]
fn sell_deal_expiry_refunds_user_wallet() {
    let t = setup();
    let sell = t.sell_ad();
    let before = t.tok.balance(&t.buyer);
    let deal = t
        .escrow
        .take_ad(&sell, &t.buyer, &DEAL, &Some(user_recipient(&t.env)));
    t.advance(2 * H + 1);
    t.escrow.refund_expired(&deal);
    assert_eq!(t.tok.balance(&t.buyer), before);
    t.assert_conserved();
}

#[test]
fn t36_open_deals_never_share_an_amount() {
    let t = setup();
    let ad = t.buy_ad(true);
    let mut seen = std::collections::BTreeSet::new();
    for _ in 0..25 {
        let d = t.escrow.get_deal(&t.take(ad));
        assert!(
            seen.insert(d.naira_kobo),
            "duplicate open amount {}",
            d.naira_kobo
        );
    }
}

/// Simulation and execution run with different host PRNG seeds. The amount is a storage
/// key, so it must not depend on them, or the transaction reads outside its footprint
/// (found on testnet: `take_ad` trapped with "contract data key outside of the footprint").
#[test]
fn deal_amount_is_independent_of_host_prng_seed() {
    let draw = |seed: u8| {
        let t = setup();
        t.env.host().set_base_prng_seed([seed; 32]).unwrap();
        let ad = t.buy_ad(true);
        let d = t.escrow.get_deal(&t.take(ad));
        (d.naira_kobo, d.reference.to_array())
    };
    assert_eq!(draw(1), draw(2));
}

#[test]
fn t36_no_free_amount_after_collisions() {
    let t = setup();
    let ad = t.buy_ad(true);
    // occupy every offset (in chunks: one invocation may write at most 200 entries)
    for chunk in 0..10u64 {
        t.env.as_contract(&t.escrow.address, || {
            for off in (chunk * 100).max(1)..((chunk + 1) * 100).min(1_000) {
                t.env.storage().persistent().set(
                    &Key::OpenAmount(t.merchant.clone(), (50_000 + off) * 100),
                    &999u64,
                );
            }
        });
    }
    assert_eq!(
        err(t.escrow.try_take_ad(&ad, &t.buyer, &DEAL, &None)),
        Error::NoFreeAmount
    );
    assert_eq!(t.escrow.get_ad(&ad).liquidity, 1_000 * USDC);
}

#[test]
fn bond_reserve_withdrawal_limited() {
    let t = setup();
    let ad = t.buy_ad(true);
    assert_eq!(
        err(t.escrow.try_withdraw_bond_reserve(&ad, &(51 * USDC))),
        Error::InsufficientBondReserve
    );
    t.escrow.withdraw_bond_reserve(&ad, &(50 * USDC));
    let deal = t.take(ad);
    t.claim(deal, &t.facts(deal, AlertKind::Debit)).unwrap();
    assert_eq!(
        err(t.escrow.try_flag_not_received(&deal, &t.teller)),
        Error::InsufficientBondReserve
    );
    assert_eq!(t.state(deal), DealState::PaidClaimed);
}

#[test]
fn asset_must_be_allowed() {
    let t = setup();
    let other = t
        .env
        .register_stellar_asset_contract_v2(Address::generate(&t.env))
        .address();
    assert_eq!(
        err(t.escrow.try_create_ad(
            &t.merchant,
            &Side::BuyAsset,
            &other,
            &RATE,
            &USDC,
            &(500 * USDC),
            &merchant_recipient(&t.env),
            &None
        )),
        Error::AssetNotAllowed
    );
}

/// A second allowed asset (EURC on testnet) runs through the same engine: the deal locks and
/// pays out that asset, and the USDC ledger next to it is untouched.
#[test]
fn a_second_asset_trades_on_its_own_ledger() {
    let t = setup();
    let eurc = t
        .env
        .register_stellar_asset_contract_v2(Address::generate(&t.env))
        .address();
    let mut cfg = t.escrow.config();
    cfg.assets.push_back(eurc.clone());
    t.escrow.set_config(&cfg);
    StellarAssetClient::new(&t.env, &eurc).mint(&t.merchant, &(100 * USDC));
    let eur = TokenClient::new(&t.env, &eurc);
    let usdc_escrow = t.tok.balance(&t.escrow.address);
    let usdc_buyer = t.tok.balance(&t.buyer);

    let ad = t.escrow.create_ad(
        &t.merchant,
        &Side::BuyAsset,
        &eurc,
        &175_000,
        &USDC,
        &(25 * USDC),
        &merchant_recipient(&t.env),
        &Some(t.teller.clone()),
    );
    t.escrow.deposit_liquidity(&ad, &(40 * USDC));
    t.escrow.deposit_bond_reserve(&ad, &(5 * USDC));
    let deal = t.escrow.take_ad(&ad, &t.buyer, &(20 * USDC), &None);
    let d = t.escrow.get_deal(&deal);
    assert_eq!(d.asset, eurc);
    // N1,750 per EURC: 20 EURC is N35,000 plus the contract's unique N1-N999 offset.
    assert!(d.naira_kobo > 3_500_000 && d.naira_kobo < 3_600_000);

    t.release(deal, &t.facts(deal, AlertKind::Credit)).unwrap();
    assert_eq!(t.state(deal), DealState::Released);
    assert_eq!(eur.balance(&t.buyer), 20 * USDC);
    assert_eq!(eur.balance(&t.escrow.address), 25 * USDC); // 20 liquidity left + 5 bond reserve
    assert_eq!(t.tok.balance(&t.escrow.address), usdc_escrow);
    assert_eq!(t.tok.balance(&t.buyer), usdc_buyer);
}

// ------------------------------------------------------------------ with real arbitration

/// Swaps the mock for the real nfa-arbitration contract with one arbiter.
fn with_real_arbitration(t: &T) -> (nfa_arbitration::NfaArbitrationClient<'static>, Address) {
    let mut cfg = t.escrow.config();
    let arb_cfg = nfa_arbitration::Config {
        admin: cfg.admin.clone(),
        escrow: t.escrow.address.clone(),
        evidence_window: 24 * H,
        ruling_window: 48 * H,
    };
    let id = t.env.register(nfa_arbitration::NfaArbitration, (arb_cfg,));
    let arb = nfa_arbitration::NfaArbitrationClient::new(&t.env, &id);
    let arbiter = Address::generate(&t.env);
    arb.add_arbiter(&arbiter);
    cfg.arbitration = Some(id);
    // Fixture only: set_config refuses to swap an arbitration contract once set.
    t.env.as_contract(&t.escrow.address, || {
        t.env.storage().instance().set(&Key::Config, &cfg);
    });
    (arb, arbiter)
}

#[test]
fn dispute_end_to_end_with_real_arbitration() {
    let t = setup();
    let (arb, arbiter) = with_real_arbitration(&t);
    let ad = t.buy_ad(true);
    let deal = t.take(ad);
    t.claim(deal, &t.facts(deal, AlertKind::Debit)).unwrap();
    t.advance(H / 2);
    t.escrow.flag_not_received(&deal, &t.teller);
    assert_eq!(arb.dispute(&deal).arbiter, None);
    t.escrow.match_bond(&deal);
    assert_eq!(arb.dispute(&deal).arbiter, Some(arbiter.clone()));
    let before = t.tok.balance(&t.buyer);
    arb.rule(&deal, &Party::Payer);
    let fee = MIN_BOND / 10;
    assert_eq!(t.tok.balance(&t.buyer), before + DEAL + 2 * MIN_BOND - fee);
    assert_eq!(t.tok.balance(&arbiter), fee);
    assert_eq!(t.state(deal), DealState::Resolved);
    assert_eq!(
        arb.dispute(&deal).state,
        nfa_arbitration::DisputeState::PayerWon
    );
    t.assert_conserved();
}

#[test]
fn t17_default_ruling_with_real_arbitration() {
    let t = setup();
    let (arb, _) = with_real_arbitration(&t);
    let ad = t.buy_ad(true);
    let deal = t.take(ad);
    t.claim(deal, &t.facts(deal, AlertKind::Debit)).unwrap();
    t.escrow.flag_not_received(&deal, &t.teller);
    t.advance(24 * H + 1);
    arb.default_ruling(&deal);
    assert_eq!(t.state(deal), DealState::Resolved);
    let a = t.escrow.get_ad(&ad);
    assert_eq!((a.liquidity, a.bond_reserve), (1_000 * USDC, 50 * USDC));
    t.assert_conserved();
}

#[test]
fn t37_late_credit_clears_real_arbitration_queue() {
    let t = setup();
    let (arb, _) = with_real_arbitration(&t);
    let ad = t.buy_ad(true);
    let deal = t.take(ad);
    t.claim(deal, &t.facts(deal, AlertKind::Debit)).unwrap();
    t.escrow.flag_not_received(&deal, &t.teller);
    t.escrow.match_bond(&deal);
    assert_eq!(arb.open_disputes().len(), 1);
    t.release(deal, &t.facts(deal, AlertKind::Credit)).unwrap();
    assert_eq!(arb.open_disputes().len(), 0);
    assert_eq!(
        arb.dispute(&deal).state,
        nfa_arbitration::DisputeState::Closed
    );
    t.assert_conserved();
}

// ------------------------------------------------------------------ real proof

const VK: &[u8] = include_bytes!("../../fixtures/testbank_credit/vk");
const PROOF: &[u8] = include_bytes!("../../fixtures/testbank_credit/proof");
const PUBLIC_INPUTS: &[u8] = include_bytes!("../../fixtures/testbank_credit/public_inputs");

/// End to end with the real verifier: a DKIM-signed TESTBANK credit alert for N50,013.00
/// to the merchant's alert address releases the deal. The deal's random amount and
/// reference are overwritten to the fixture's values (the PRNG can't be steered to them).
#[test]
fn real_testbank_proof_releases_deal() {
    let env = Env::default();
    env.mock_all_auths();
    env.cost_estimate().budget().reset_unlimited();
    let fixture_time = 1_797_354_000u64; // the alert's signed Date
    env.ledger().with_mut(|l| l.timestamp = fixture_time - 600);
    let admin = Address::generate(&env);
    let token = env
        .register_stellar_asset_contract_v2(admin.clone())
        .address();
    let pi: std::vec::Vec<BytesN<32>> = PUBLIC_INPUTS
        .chunks(32)
        .map(|c| BytesN::from_array(&env, &c.try_into().unwrap()))
        .collect();
    let mut inputs = Vec::new(&env);
    for x in &pi {
        inputs.push_back(x.clone());
    }

    let registry_id = env.register(NfaRegistry, (admin.clone(), 0u64));
    let registry = NfaRegistryClient::new(&env, &registry_id);
    let pid = registry.propose_key(
        &bank(),
        &KeyEntry {
            key_hash: pi[0].clone(),
            dkim_domain_hash: pi[1].clone(),
            from_domain_hash: pi[2].clone(),
            selector: String::from_str(&env, "nfa2026"),
            key_bits: 2048,
            binding: BindingMethod::ToAddress,
            valid_from: 0,
            valid_until: 0,
            kind_mask: 1,
            revoked: false,
        },
    );
    registry.execute_key(&pid);

    let verifier_id = env.register(nfa_verifier::NfaVerifier, (admin.clone(), 0u64));
    let verifier = nfa_verifier::NfaVerifierClient::new(&env, &verifier_id);
    let circuit = symbol_short!("tb_credit");
    let cp = verifier.propose_circuit(
        &circuit,
        &bank(),
        &AlertKind::Credit,
        &BindingMethod::ToAddress,
        &ProofSystem::UltraHonkKeccakZk,
        &Bytes::from_slice(&env, VK),
    );
    verifier.execute_circuit(&cp);

    let mut assets = Vec::new(&env);
    assets.push_back(token.clone());
    let cfg = Config {
        admin: admin.clone(),
        registry: registry_id,
        verifier: verifier_id.clone(),
        arbitration: None,
        assets,
        window_teller: 2 * H,
        window_classic: 4 * H,
        auto_flag_after: H / 2,
        pay_window: H,
        refund_grace: H,
        escalate_after: 24 * H,
        min_bond: MIN_BOND,
        bond_bps: 500,
        arbiter_fee_bps: 1_000,
        max_deal: 10_000 * USDC,
        tiers: Vec::new(&env),
    };
    let escrow_id = env.register(NfaEscrow, (cfg,));
    let escrow = NfaEscrowClient::new(&env, &escrow_id);
    verifier.set_consumer(&escrow_id, &true);

    let merchant = Address::generate(&env);
    let buyer = Address::generate(&env);
    StellarAssetClient::new(&env, &token).mint(&merchant, &(1_000 * USDC));
    let recipient = NairaRecipient {
        bank_id: bank(),
        email_hash: pi[3].clone(),
        last4: 3456,
        name_hash: zero(&env),
    };
    let ad = escrow.create_ad(
        &merchant,
        &Side::BuyAsset,
        &token,
        &RATE,
        &USDC,
        &(500 * USDC),
        &recipient,
        &None,
    );
    escrow.deposit_liquidity(&ad, &(100 * USDC));
    let deal = escrow.take_ad(&ad, &buyer, &DEAL, &None);

    env.as_contract(&escrow_id, || {
        let mut d: Deal = env.storage().persistent().get(&Key::Deal(deal)).unwrap();
        env.storage()
            .persistent()
            .remove(&Key::OpenAmount(merchant.clone(), d.naira_kobo));
        d.naira_kobo = 5_001_300;
        let mut r = [0u8; 32];
        r[1..11].copy_from_slice(b"NFA-7F3K2Q");
        d.reference = BytesN::from_array(&env, &r);
        env.storage().persistent().set(&Key::Deal(deal), &d);
        env.storage()
            .persistent()
            .set(&Key::OpenAmount(merchant.clone(), d.naira_kobo), &deal);
    });

    env.ledger().with_mut(|l| l.timestamp = fixture_time + 30);
    let proof = Bytes::from_slice(&env, PROOF);
    // a tampered proof is refused and changes nothing
    let mut bad = PROOF.to_vec();
    bad[100] ^= 1;
    assert_eq!(
        err(escrow.try_release_with_proof(
            &deal,
            &circuit,
            &Bytes::from_slice(&env, &bad),
            &inputs
        )),
        Error::ProofRejected
    );

    env.cost_estimate().budget().reset_default();
    escrow.release_with_proof(&deal, &circuit, &proof, &inputs);
    let (cpu, mem) = (
        env.cost_estimate().budget().cpu_instruction_cost(),
        env.cost_estimate().budget().memory_bytes_cost(),
    );
    std::println!("BENCH release_with_proof (verify + registry + nullifier + transfer): cpu_insns={cpu} mem_bytes={mem}");
    // Soroban per-transaction limits: 400M instructions, 40 MiB memory.
    assert!(cpu < 400_000_000 && mem < 41_943_040);
    env.cost_estimate().budget().reset_unlimited();
    assert_eq!(escrow.get_deal(&deal).state, DealState::Released);
    assert_eq!(TokenClient::new(&env, &token).balance(&buyer), DEAL);
    assert!(verifier.is_nullifier_used(&pi[4]));
    assert_eq!(escrow.get_reputation(&merchant).verified_trades, 1);

    // T7 with a real alert: the same email can't pay a second deal
    let deal2 = escrow.take_ad(&ad, &buyer, &DEAL, &None);
    let fixture_ref = escrow.get_deal(&deal).reference;
    env.as_contract(&escrow_id, || {
        let mut d: Deal = env.storage().persistent().get(&Key::Deal(deal2)).unwrap();
        d.naira_kobo = 5_001_300;
        d.reference = fixture_ref.clone();
        d.created_at = fixture_time - 600;
        env.storage().persistent().set(&Key::Deal(deal2), &d);
    });
    assert_eq!(
        err(escrow.try_release_with_proof(&deal2, &circuit, &proof, &inputs)),
        Error::AlertAlreadyUsed
    );
}

mod props;

#[test]
fn admin_cannot_swap_the_verifier_registry_or_arbitration() {
    let t = setup();
    let cfg = t.escrow.config();
    let evil = Address::generate(&t.env);
    let mut c = cfg.clone();
    c.verifier = evil.clone();
    assert_eq!(err(t.escrow.try_set_config(&c)), Error::ConfigLocked);
    let mut c = cfg.clone();
    c.registry = evil.clone();
    assert_eq!(err(t.escrow.try_set_config(&c)), Error::ConfigLocked);
    let mut c = cfg.clone();
    c.arbitration = Some(evil);
    assert_eq!(err(t.escrow.try_set_config(&c)), Error::ConfigLocked);
    let mut c = cfg.clone();
    c.arbitration = None;
    assert_eq!(err(t.escrow.try_set_config(&c)), Error::ConfigLocked);
    // Tuning within bounds is allowed.
    let mut c = cfg.clone();
    c.window_teller = 3 * H;
    t.escrow.set_config(&c);
    assert_eq!(t.escrow.config().window_teller, 3 * H);
}

#[test]
fn config_bounds_keep_windows_and_bonds_sane() {
    let t = setup();
    let cfg = t.escrow.config();
    let cases: [fn(&mut Config); 14] = [
        |c| c.window_teller = 0, // instant default
        |c| c.window_classic = 10,
        |c| c.auto_flag_after = c.window_teller, // Teller could never flag in time
        |c| c.pay_window = 0,
        |c| c.escalate_after = 1,
        |c| c.bond_bps = 9_000, // confiscatory bond
        |c| c.arbiter_fee_bps = 10_000,
        |c| c.refund_grace = 0, // late alerts cut off at pay_by
        |c| c.refund_grace = 25 * H,
        |c| c.pay_window = 25 * H,
        |c| c.window_teller = 8 * 24 * H, // stalls an unproven claim
        |c| c.window_classic = 8 * 24 * H,
        |c| c.escalate_after = 15 * 24 * H,
        |c| c.min_bond = c.max_deal + 1, // nobody could post it
    ];
    for f in cases {
        let mut c = cfg.clone();
        f(&mut c);
        assert_eq!(err(t.escrow.try_set_config(&c)), Error::BadConfig);
    }
    assert_eq!(t.escrow.config(), cfg);
}

fn tiers(env: &Env, t: &[(i128, i128)]) -> Vec<Tier> {
    let mut v = Vec::new(env);
    for (min_reserve, max_deal) in t {
        v.push_back(Tier {
            min_reserve: *min_reserve,
            max_deal: *max_deal,
        });
    }
    v
}

#[test]
fn staking_tiers_cap_deals_by_bond_reserve() {
    let t = setup();
    let mut c = t.escrow.config();
    c.tiers = tiers(
        &t.env,
        &[
            (0, 20 * USDC),
            (100 * USDC, 200 * USDC),
            (300 * USDC, 500 * USDC),
        ],
    );
    t.escrow.set_config(&c);
    let ad = t.buy_ad(true); // 50 USDC reserve: tier 1, 20 USDC per deal
    assert_eq!(
        t.escrow.ad_tier(&ad),
        TierStatus {
            tier: 1,
            max_deal: 20 * USDC,
            next_min_reserve: Some(100 * USDC)
        }
    );
    assert_eq!(
        err(t.escrow.try_take_ad(&ad, &t.buyer, &(21 * USDC), &None)),
        Error::AboveTierLimit
    );
    t.escrow.take_ad(&ad, &t.buyer, &(20 * USDC), &None);

    // Staking more reserve unlocks the next tier.
    t.escrow.deposit_bond_reserve(&ad, &(50 * USDC));
    assert_eq!(t.escrow.ad_tier(&ad).tier, 2);
    t.escrow.take_ad(&ad, &t.buyer, &(150 * USDC), &None);
    t.escrow.deposit_bond_reserve(&ad, &(200 * USDC));
    assert_eq!(
        t.escrow.ad_tier(&ad),
        TierStatus {
            tier: 3,
            max_deal: 500 * USDC,
            next_min_reserve: None
        }
    );
    // Withdrawing reserve drops the tier again.
    t.escrow.withdraw_bond_reserve(&ad, &(250 * USDC));
    assert_eq!(t.escrow.ad_tier(&ad).tier, 1);
    t.assert_conserved();
}

#[test]
fn below_the_lowest_tier_an_ad_cannot_open_deals() {
    let t = setup();
    let mut c = t.escrow.config();
    c.tiers = tiers(&t.env, &[(100 * USDC, 200 * USDC)]);
    t.escrow.set_config(&c);
    let ad = t.buy_ad(true); // 50 USDC reserve
    assert_eq!(t.escrow.ad_tier(&ad).max_deal, 0);
    assert_eq!(
        err(t.escrow.try_take_ad(&ad, &t.buyer, &DEAL, &None)),
        Error::AboveTierLimit
    );
}

#[test]
fn no_tiers_means_only_the_global_cap() {
    let t = setup();
    let ad = t.buy_ad(true);
    assert_eq!(
        t.escrow.ad_tier(&ad),
        TierStatus {
            tier: 0,
            max_deal: 10_000 * USDC,
            next_min_reserve: None
        }
    );
}

#[test]
fn tiers_must_ascend_and_stay_under_the_global_cap() {
    let t = setup();
    let cfg = t.escrow.config();
    for bad in [
        &[(100 * USDC, 50 * USDC), (50 * USDC, 100 * USDC)][..], // reserves descend
        &[(0, 100 * USDC), (50 * USDC, 100 * USDC)][..],         // caps don't rise
        &[(0, 20_000 * USDC)][..],                               // above max_deal
        &[(-1, 10 * USDC)][..],
    ] {
        let mut c = cfg.clone();
        c.tiers = tiers(&t.env, bad);
        assert_eq!(err(t.escrow.try_set_config(&c)), Error::BadConfig);
    }
}
