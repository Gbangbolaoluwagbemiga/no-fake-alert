//! nfa-attest tests: order rules with a mock verifier (so each check can be broken on its
//! own), and one run of the real UltraHonk verifier on a real TESTBANK alert proof.
extern crate std;

use super::*;
use nfa_interface::{BindingMethod, CircuitInfo, PaymentFacts, ProofSystem};
use nfa_registry::{KeyEntry, NfaRegistry, NfaRegistryClient};
use soroban_sdk::{
    contract, contractimpl, symbol_short,
    testutils::{Address as _, Events as _, Ledger},
    Event as _, InvokeError, String,
};

#[contracttype]
enum MockKey {
    Facts(BytesN<32>),
    Used(BytesN<32>),
    Consumer(Address),
}

/// Stands in for nfa-verifier: a proof verifies iff the test registered facts for it.
/// Nullifiers and the consumer allowlist behave like the real one.
#[contract]
pub struct MockVerifier;

#[contractimpl]
impl MockVerifier {
    pub fn set_facts(env: Env, proof: Bytes, facts: PaymentFacts) {
        let k: BytesN<32> = env.crypto().sha256(&proof).into();
        env.storage().persistent().set(&MockKey::Facts(k), &facts);
    }
    pub fn set_consumer(env: Env, c: Address) {
        env.storage().persistent().set(&MockKey::Consumer(c), &true);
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
        if !env.storage().persistent().has(&MockKey::Consumer(consumer)) {
            return Err(VerifierError::NotAConsumer);
        }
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

const T0: u64 = 1_797_340_000;
const HOUR: u64 = 3_600;

fn b32(env: &Env, n: u8) -> BytesN<32> {
    BytesN::from_array(env, &[n; 32])
}
fn bank() -> Symbol {
    symbol_short!("TESTBANK")
}

struct T {
    env: Env,
    attest: NfaAttestClient<'static>,
    attest_id: Address,
    verifier: MockVerifierClient<'static>,
    /// Two unrelated platforms, e.g. two P2P exchanges.
    a: Address,
    b: Address,
}

fn setup() -> T {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().with_mut(|l| l.timestamp = T0);
    let admin = Address::generate(&env);
    let registry_id = env.register(NfaRegistry, (admin.clone(), 0u64));
    let registry = NfaRegistryClient::new(&env, &registry_id);
    let pid = registry.propose_key(
        &bank(),
        &KeyEntry {
            key_hash: b32(&env, 1),
            dkim_domain_hash: b32(&env, 2),
            from_domain_hash: b32(&env, 3),
            selector: String::from_str(&env, "nfa2026"),
            key_bits: 2048,
            binding: BindingMethod::ToAddress,
            valid_from: 0,
            valid_until: 0,
            kind_mask: 3,
            revoked: false,
        },
    );
    registry.execute_key(&pid);
    let verifier_id = env.register(MockVerifier, ());
    let verifier = MockVerifierClient::new(&env, &verifier_id);
    let attest_id = env.register(NfaAttest, (verifier_id.clone(), registry_id));
    verifier.set_consumer(&attest_id);
    T {
        attest: NfaAttestClient::new(&env, &attest_id),
        attest_id,
        verifier,
        a: Address::generate(&env),
        b: Address::generate(&env),
        env,
    }
}

/// The merchant every order below pays: its salted inbox hash and account digits.
fn terms(env: &Env, kobo: u64, add_offset: bool) -> OrderTerms {
    OrderTerms {
        bank_id: bank(),
        recipient_email_hash: b32(env, 9),
        recipient_last4: 3456,
        amount_kobo: kobo,
        add_offset,
        expires_in: HOUR,
    }
}

fn id(env: &Env, n: u8) -> BytesN<32> {
    let mut a = [0u8; 32];
    a[31] = n;
    BytesN::from_array(env, &a)
}

/// Facts a genuine credit alert for `order` would produce; tests then break one field.
fn facts(t: &T, o: &Order, nullifier: u8) -> PaymentFacts {
    PaymentFacts {
        circuit_id: symbol_short!("tb_credit"),
        bank_id: bank(),
        kind: AlertKind::Credit,
        binding: BindingMethod::ToAddress,
        key_hash: b32(&t.env, 1),
        dkim_domain_hash: b32(&t.env, 2),
        from_domain_hash: b32(&t.env, 3),
        to_hash: o.recipient_email_hash.clone(),
        nullifier: b32(&t.env, nullifier),
        amount_kobo: o.amount_kobo,
        reference: BytesN::from_array(&t.env, &[0u8; 32]),
        account_last4: 3456,
        timestamp: o.created_at + 60,
        recipient_last4: 0,
        recipient_name_hash: BytesN::from_array(&t.env, &[0u8; 32]),
        session_id_hash: BytesN::from_array(&t.env, &[0u8; 32]),
        sender_name_hash: b32(&t.env, 0x5E),
    }
}

/// Registers `f` for a fresh proof blob and submits it for `(platform, order_id)`.
fn submit(
    t: &T,
    platform: &Address,
    order_id: &BytesN<32>,
    f: PaymentFacts,
    tag: u8,
) -> Result<Verification, u32> {
    let proof = Bytes::from_array(&t.env, &[tag; 8]);
    t.verifier.set_facts(&proof, &f);
    match t.attest.try_submit_proof(
        platform,
        order_id,
        &symbol_short!("tb_credit"),
        &proof,
        &Vec::new(&t.env),
    ) {
        Ok(Ok(v)) => Ok(v),
        Err(Ok(e)) => Err(e as u32),
        Err(Err(InvokeError::Contract(c))) => Err(c),
        other => panic!("unexpected {other:?}"),
    }
}

fn open_err(t: &T, platform: &Address, order_id: &BytesN<32>, terms: &OrderTerms) -> Error {
    match t.attest.try_open_order(platform, order_id, terms) {
        Err(Ok(e)) => e,
        other => panic!("expected an error, got {other:?}"),
    }
}

#[test]
fn a_platform_opens_an_order_and_a_proof_verifies_it() {
    let t = setup();
    let o = t
        .attest
        .open_order(&t.a, &id(&t.env, 1), &terms(&t.env, 5_000_000, true));
    // ₦50,000 plus a ₦1–999 offset the contract picked, whole naira.
    assert!(o.amount_kobo > 5_000_000 && o.amount_kobo < 5_100_000);
    assert_eq!(o.amount_kobo % 100, 0);
    assert_eq!(&o.reference.to_array()[1..5], b"NFA-");
    assert_eq!(o.status, OrderStatus::Open);
    assert!(!t.attest.is_verified(&t.a, &id(&t.env, 1)));

    let v = submit(&t, &t.a, &id(&t.env, 1), facts(&t, &o, 7), 1).unwrap();
    assert_eq!(v.nullifier, b32(&t.env, 7));
    assert_eq!(v.alert_time, o.created_at + 60);
    assert_eq!(v.sender_name_hash, b32(&t.env, 0x5E));
    assert!(t.attest.is_verified(&t.a, &id(&t.env, 1)));
    let after = t.attest.order(&t.a, &id(&t.env, 1));
    assert_eq!(after.status, OrderStatus::Verified);
    assert_eq!(t.attest.verification(&t.a, &id(&t.env, 1)), v);
    assert_eq!(
        t.attest.try_verification(&t.b, &id(&t.env, 1)),
        Err(Ok(Error::NotVerified))
    );
    assert!(t.verifier.is_nullifier_used(&b32(&t.env, 7)));
    let s = t.attest.platform_stats(&t.a);
    assert_eq!(
        (s.opened, s.verified, s.cancelled, s.verified_kobo),
        (1, 1, 0, o.amount_kobo)
    );
    assert_eq!(t.attest.totals(), s);
    assert_eq!(t.attest.platform_stats(&t.b), Stats::default());
}

#[test]
fn only_the_platform_can_open_or_cancel_its_orders() {
    let t = setup();
    t.attest
        .open_order(&t.a, &id(&t.env, 1), &terms(&t.env, 5_000_000, true));
    let auths = t.env.auths();
    assert_eq!(auths.len(), 1);
    assert_eq!(auths[0].0, t.a);
    t.attest.cancel_order(&t.a, &id(&t.env, 1));
    assert_eq!(t.env.auths()[0].0, t.a);
}

#[test]
fn submitting_a_proof_needs_no_one_s_signature() {
    let t = setup();
    let o = t
        .attest
        .open_order(&t.a, &id(&t.env, 1), &terms(&t.env, 5_000_000, true));
    submit(&t, &t.a, &id(&t.env, 1), facts(&t, &o, 7), 1).unwrap();
    // The proof alone decides; the merchant's Teller (or anyone) relays it.
    assert!(t.env.auths().iter().all(|(who, _)| *who == t.attest_id));
}

#[test]
fn one_alert_verifies_one_order_across_all_platforms() {
    let t = setup();
    let oa = t
        .attest
        .open_order(&t.a, &id(&t.env, 1), &terms(&t.env, 5_000_000, false));
    submit(&t, &t.a, &id(&t.env, 1), facts(&t, &oa, 7), 1).unwrap();
    // The same amount is free again, so platform B opens an order a scammer hopes to pay
    // with the alert already used on A.
    let ob = t
        .attest
        .open_order(&t.b, &id(&t.env, 1), &terms(&t.env, 5_000_000, false));
    let mut reused = facts(&t, &ob, 7);
    reused.timestamp = ob.created_at; // even if it weren't too early
    assert_eq!(
        submit(&t, &t.b, &id(&t.env, 1), reused, 2),
        Err(PaymentError::AlreadyUsed as u32)
    );
    assert!(!t.attest.is_verified(&t.b, &id(&t.env, 1)));
}

#[test]
fn an_alert_can_t_be_steered_to_a_look_alike_order_on_another_platform() {
    let t = setup();
    let oa = t
        .attest
        .open_order(&t.a, &id(&t.env, 1), &terms(&t.env, 5_001_300, false));
    // While A's order to this merchant for ₦50,013 is open, nobody can open another one
    // for the same merchant and amount, on any platform.
    assert_eq!(
        open_err(&t, &t.b, &id(&t.env, 9), &terms(&t.env, 5_001_300, false)),
        Error::AmountInUse
    );
    // A different merchant can have the same amount.
    let mut other = terms(&t.env, 5_001_300, false);
    other.recipient_email_hash = b32(&t.env, 0x0F);
    t.attest.open_order(&t.b, &id(&t.env, 9), &other);
    // With add_offset the contract steps around taken amounts by itself.
    let ob = t
        .attest
        .open_order(&t.b, &id(&t.env, 10), &terms(&t.env, 5_000_000, true));
    assert_ne!(ob.amount_kobo, oa.amount_kobo);
}

#[test]
fn teller_finds_the_one_open_order_an_alert_pays() {
    let t = setup();
    let o = t
        .attest
        .open_order(&t.a, &id(&t.env, 1), &terms(&t.env, 5_000_000, true));
    let find = |kobo: u64| {
        t.attest
            .order_for_amount(&bank(), &b32(&t.env, 9), &3456, &kobo)
    };
    assert_eq!(find(o.amount_kobo), Some(o.clone()));
    // Another amount, or another merchant with the same amount, finds nothing.
    assert_eq!(find(o.amount_kobo + 100), None);
    assert_eq!(
        t.attest
            .order_for_amount(&bank(), &b32(&t.env, 0x0F), &3456, &o.amount_kobo),
        None
    );
    // Once verified (or expired, or cancelled) the order no longer waits for a payment.
    submit(&t, &t.a, &id(&t.env, 1), facts(&t, &o, 7), 1).unwrap();
    assert_eq!(find(o.amount_kobo), None);
    let o2 = t
        .attest
        .open_order(&t.b, &id(&t.env, 2), &terms(&t.env, 5_000_000, true));
    t.env.ledger().with_mut(|l| l.timestamp += HOUR + 1);
    assert_eq!(find(o2.amount_kobo), None);
}

#[test]
fn verified_cancelled_and_expired_orders_free_their_amount() {
    let t = setup();
    let tm = terms(&t.env, 5_001_300, false);
    let o1 = t.attest.open_order(&t.a, &id(&t.env, 1), &tm);
    submit(&t, &t.a, &id(&t.env, 1), facts(&t, &o1, 7), 1).unwrap();
    t.attest.open_order(&t.a, &id(&t.env, 2), &tm);
    t.attest.cancel_order(&t.a, &id(&t.env, 2));
    t.attest.open_order(&t.b, &id(&t.env, 3), &tm);
    t.env.ledger().with_mut(|l| l.timestamp += HOUR + 1);
    t.attest.open_order(&t.b, &id(&t.env, 4), &tm);
    assert_eq!(t.attest.platform_stats(&t.a).cancelled, 1);
}

#[test]
fn the_proof_must_match_the_order() {
    let t = setup();
    let o = t
        .attest
        .open_order(&t.a, &id(&t.env, 1), &terms(&t.env, 5_000_000, true));
    let oid = id(&t.env, 1);
    let mut f = facts(&t, &o, 7);
    f.to_hash = b32(&t.env, 0x0F); // a credit to someone else's inbox (self-transfer, T30)
    assert_eq!(
        submit(&t, &t.a, &oid, f, 1),
        Err(PaymentError::WrongRecipient as u32)
    );
    let mut f = facts(&t, &o, 7);
    f.amount_kobo -= 100; // ₦1 short
    assert_eq!(
        submit(&t, &t.a, &oid, f, 2),
        Err(PaymentError::WrongAmount as u32)
    );
    let mut f = facts(&t, &o, 7);
    f.timestamp = o.created_at - 1; // a transfer from before the order
    assert_eq!(
        submit(&t, &t.a, &oid, f, 3),
        Err(PaymentError::TooEarly as u32)
    );
    let mut f = facts(&t, &o, 7);
    f.kind = AlertKind::Debit; // the buyer's debit alert isn't proof the merchant was paid
    assert_eq!(
        submit(&t, &t.a, &oid, f, 4),
        Err(PaymentError::WrongKind as u32)
    );
    let mut f = facts(&t, &o, 7);
    f.key_hash = b32(&t.env, 77); // a key the registry doesn't list (forged signer)
    assert_eq!(
        submit(&t, &t.a, &oid, f, 5),
        Err(PaymentError::KeyNotValid as u32)
    );
    let mut f = facts(&t, &o, 7);
    f.bank_id = symbol_short!("OTHERBANK");
    assert_eq!(
        submit(&t, &t.a, &oid, f, 6),
        Err(PaymentError::WrongBank as u32)
    );
    let mut f = facts(&t, &o, 7);
    f.reference = b32(&t.env, 4); // a narration that names another order
    assert_eq!(
        submit(&t, &t.a, &oid, f, 7),
        Err(PaymentError::WrongReference as u32)
    );
    // An unknown proof blob is rejected by the verifier itself.
    match t.attest.try_submit_proof(
        &t.a,
        &oid,
        &symbol_short!("tb_credit"),
        &Bytes::from_array(&t.env, &[0xEE; 8]),
        &Vec::new(&t.env),
    ) {
        Err(Err(InvokeError::Contract(c))) => assert_eq!(c, PaymentError::ProofRejected as u32),
        other => panic!("unexpected {other:?}"),
    }
    // None of that touched the order or the alert.
    assert_eq!(t.attest.order(&t.a, &oid).status, OrderStatus::Open);
    assert!(!t.verifier.is_nullifier_used(&b32(&t.env, 7)));
    // The genuine alert still verifies (a truncated narration is fine: amount is the match).
    submit(&t, &t.a, &oid, facts(&t, &o, 7), 8).unwrap();
}

#[test]
fn closed_and_expired_orders_take_no_proof() {
    let t = setup();
    let o = t
        .attest
        .open_order(&t.a, &id(&t.env, 1), &terms(&t.env, 5_000_000, true));
    submit(&t, &t.a, &id(&t.env, 1), facts(&t, &o, 7), 1).unwrap();
    assert_eq!(
        submit(&t, &t.a, &id(&t.env, 1), facts(&t, &o, 8), 2),
        Err(Error::NotOpen as u32)
    );
    assert_eq!(
        t.attest.try_cancel_order(&t.a, &id(&t.env, 1)),
        Err(Ok(Error::NotOpen))
    );

    let o2 = t
        .attest
        .open_order(&t.a, &id(&t.env, 2), &terms(&t.env, 5_000_000, true));
    t.attest.cancel_order(&t.a, &id(&t.env, 2));
    assert_eq!(
        submit(&t, &t.a, &id(&t.env, 2), facts(&t, &o2, 9), 3),
        Err(Error::NotOpen as u32)
    );

    let o3 = t
        .attest
        .open_order(&t.a, &id(&t.env, 3), &terms(&t.env, 5_000_000, true));
    t.env.ledger().with_mut(|l| l.timestamp = o3.expires_at + 1);
    assert_eq!(
        submit(&t, &t.a, &id(&t.env, 3), facts(&t, &o3, 10), 4),
        Err(Error::Expired as u32)
    );
    assert_eq!(
        submit(&t, &t.a, &id(&t.env, 200), facts(&t, &o3, 11), 5),
        Err(Error::OrderNotFound as u32)
    );
}

#[test]
fn bad_orders_are_refused() {
    let t = setup();
    t.attest
        .open_order(&t.a, &id(&t.env, 1), &terms(&t.env, 5_000_000, true));
    assert_eq!(
        open_err(&t, &t.a, &id(&t.env, 1), &terms(&t.env, 7_000_000, true)),
        Error::OrderExists
    );
    // Order ids are per platform: B may use the same id.
    t.attest
        .open_order(&t.b, &id(&t.env, 1), &terms(&t.env, 7_000_000, true));
    assert_eq!(
        open_err(&t, &t.a, &id(&t.env, 2), &terms(&t.env, 99, false)),
        Error::BadAmount
    );
    assert_eq!(
        open_err(
            &t,
            &t.a,
            &id(&t.env, 2),
            &terms(&t.env, 1_000_000_100, false)
        ),
        Error::BadAmount
    );
    let mut tm = terms(&t.env, 5_000_000, true);
    tm.expires_in = MIN_EXPIRY - 1;
    assert_eq!(open_err(&t, &t.a, &id(&t.env, 2), &tm), Error::BadExpiry);
    tm.expires_in = MAX_EXPIRY + 1;
    assert_eq!(open_err(&t, &t.a, &id(&t.env, 2), &tm), Error::BadExpiry);
    let mut tm = terms(&t.env, 5_000_000, true);
    tm.recipient_email_hash = BytesN::from_array(&t.env, &[0u8; 32]);
    tm.recipient_last4 = 0;
    assert_eq!(
        open_err(&t, &t.a, &id(&t.env, 2), &tm),
        Error::RecipientNotBound
    );
}

#[test]
fn events_tell_the_platform_what_happened() {
    let t = setup();
    let o = t
        .attest
        .open_order(&t.a, &id(&t.env, 1), &terms(&t.env, 5_000_000, true));
    assert_eq!(
        t.env.events().all().filter_by_contract(&t.attest_id),
        std::vec![OrderOpened {
            platform: t.a.clone(),
            order_id: id(&t.env, 1),
            bank_id: bank(),
            amount_kobo: o.amount_kobo,
            reference: o.reference.clone(),
            expires_at: o.expires_at,
        }
        .to_xdr(&t.env, &t.attest_id)]
    );
    submit(&t, &t.a, &id(&t.env, 1), facts(&t, &o, 7), 1).unwrap();
    // A platform's backend (or the NFA API webhook) releases on exactly this event.
    assert_eq!(
        t.env.events().all().filter_by_contract(&t.attest_id),
        std::vec![PaymentVerified {
            platform: t.a.clone(),
            order_id: id(&t.env, 1),
            bank_id: bank(),
            amount_kobo: o.amount_kobo,
            nullifier: b32(&t.env, 7),
            alert_time: o.created_at + 60,
        }
        .to_xdr(&t.env, &t.attest_id)]
    );
}

// ------------------------------------------------- real proof, real verifier

const VK: &[u8] = include_bytes!("../../fixtures/testbank_credit/vk");
const PROOF: &[u8] = include_bytes!("../../fixtures/testbank_credit/proof");
const PUBLIC_INPUTS: &[u8] = include_bytes!("../../fixtures/testbank_credit/public_inputs");

#[test]
fn real_testbank_proof_verifies_an_order_through_the_real_verifier() {
    let env = Env::default();
    env.mock_all_auths();
    env.cost_estimate().budget().reset_unlimited();
    let fixture_time = 1_797_354_000u64; // the alert's signed Date
    env.ledger().with_mut(|l| l.timestamp = fixture_time - 600);
    let admin = Address::generate(&env);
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

    let attest_id = env.register(NfaAttest, (verifier_id.clone(), registry_id));
    let attest = NfaAttestClient::new(&env, &attest_id);
    let platform = Address::generate(&env);
    let order_id = BytesN::from_array(&env, &[0xAB; 32]);
    // The fixture alert credits ₦50,013.00 to the TESTBANK inbox committed in pi[3].
    let o = attest.open_order(
        &platform,
        &order_id,
        &OrderTerms {
            bank_id: bank(),
            recipient_email_hash: pi[3].clone(),
            recipient_last4: 3456,
            amount_kobo: 5_001_300,
            add_offset: false,
            expires_in: HOUR,
        },
    );
    // Its narration is NFA-7F3K2Q; give the order that reference.
    env.as_contract(&attest_id, || {
        let mut ord = o.clone();
        let mut r = [0u8; 32];
        r[1..11].copy_from_slice(b"NFA-7F3K2Q");
        ord.reference = BytesN::from_array(&env, &r);
        env.storage()
            .persistent()
            .set(&Key::Order(platform.clone(), order_id.clone()), &ord);
    });
    env.ledger().with_mut(|l| l.timestamp = fixture_time + 30);
    let proof = Bytes::from_slice(&env, PROOF);

    assert_eq!(
        attest.try_submit_proof(&platform, &order_id, &circuit, &proof, &inputs),
        Err(Ok(Error::NotAConsumer))
    );
    assert!(!attest.is_verified(&platform, &order_id));
    verifier.set_consumer(&attest_id, &true);

    env.cost_estimate().budget().reset_default();
    let v = attest.submit_proof(&platform, &order_id, &circuit, &proof, &inputs);
    let (cpu, mem) = (
        env.cost_estimate().budget().cpu_instruction_cost(),
        env.cost_estimate().budget().memory_bytes_cost(),
    );
    std::println!("BENCH attest.submit_proof (verify + registry + nullifier): cpu_insns={cpu} mem_bytes={mem}");
    assert!(cpu < 400_000_000 && mem < 41_943_040);
    assert!(attest.is_verified(&platform, &order_id));
    assert_eq!(v.nullifier, pi[4]);
    assert_eq!(v.alert_time, fixture_time);
    assert!(verifier.is_nullifier_used(&pi[4]));
}
