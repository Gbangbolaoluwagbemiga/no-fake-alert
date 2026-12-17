//! Match-fund tests: the money rules with a mock verifier, and one run of the real
//! UltraHonk verifier on a real proof of a DKIM-signed TESTBANK alert.
extern crate std;

use super::*;
use nfa_interface::{BindingMethod, CircuitInfo, PaymentFacts, ProofSystem, VerifierError};
use nfa_registry::{KeyEntry, NfaRegistry, NfaRegistryClient};
use soroban_sdk::{
    contract, contractimpl, symbol_short,
    testutils::{Address as _, Ledger},
    token::StellarAssetClient,
    InvokeError,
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
const USDC: i128 = 10_000_000;
const RATE: i128 = 160_000; // ₦1,600 per USDC
const DAY: u64 = 86_400;

fn b32(env: &Env, n: u8) -> BytesN<32> {
    BytesN::from_array(env, &[n; 32])
}
fn bank() -> Symbol {
    symbol_short!("TESTBANK")
}

struct T {
    env: Env,
    fund: NfaMatchFundClient<'static>,
    verifier: MockVerifierClient<'static>,
    token: Address,
    sponsor: Address,
    school: Address,
    donor: Address,
}

fn setup() -> T {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().with_mut(|l| l.timestamp = T0);
    let admin = Address::generate(&env);
    let token = env
        .register_stellar_asset_contract_v2(admin.clone())
        .address();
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
    let fund_id = env.register(NfaMatchFund, (verifier_id.clone(), registry_id));
    verifier.set_consumer(&fund_id);
    let sponsor = Address::generate(&env);
    StellarAssetClient::new(&env, &token).mint(&sponsor, &(1_000 * USDC));
    T {
        fund: NfaMatchFundClient::new(&env, &fund_id),
        verifier,
        token,
        sponsor,
        school: Address::generate(&env),
        donor: Address::generate(&env),
        env,
    }
}

fn recipient(env: &Env) -> BankRecipient {
    BankRecipient {
        bank_id: bank(),
        email_hash: b32(env, 9),
        last4: 3456,
    }
}

fn campaign(t: &T, budget: i128, match_bps: u32) -> u32 {
    t.fund.create_campaign(
        &t.sponsor,
        &t.school,
        &recipient(&t.env),
        &t.token,
        &String::from_str(&t.env, "Books for Ikorodu Primary"),
        &RATE,
        &match_bps,
        &budget,
        &(T0 + 7 * DAY),
    )
}

/// Facts a valid credit alert for `pledge` would produce; tests then break one field.
fn facts(t: &T, pledge: u64, nullifier: u8) -> PaymentFacts {
    let p = t.fund.pledge_info(&pledge);
    PaymentFacts {
        circuit_id: symbol_short!("tb_credit"),
        bank_id: bank(),
        kind: AlertKind::Credit,
        binding: BindingMethod::ToAddress,
        key_hash: b32(&t.env, 1),
        dkim_domain_hash: b32(&t.env, 2),
        from_domain_hash: b32(&t.env, 3),
        to_hash: b32(&t.env, 9),
        nullifier: b32(&t.env, nullifier),
        amount_kobo: p.amount_kobo,
        reference: p.reference,
        account_last4: 3456,
        timestamp: p.created_at + 60,
        recipient_last4: 0,
        recipient_name_hash: b32(&t.env, 0),
        session_id_hash: b32(&t.env, 0),
        sender_name_hash: b32(&t.env, 0),
    }
}

/// Registers `f` for a fresh proof blob and settles `pledge` with it.
fn settle_with(t: &T, pledge: u64, f: PaymentFacts, tag: u8) -> Result<i128, u32> {
    let proof = Bytes::from_array(&t.env, &[tag; 8]);
    t.verifier.set_facts(&proof, &f);
    match t.fund.try_settle(
        &pledge,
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

fn bal(t: &T, who: &Address) -> i128 {
    TokenClient::new(&t.env, &t.token).balance(who)
}

#[test]
fn proven_donation_unlocks_matched_usdc_for_the_beneficiary() {
    let t = setup();
    let c = campaign(&t, 100 * USDC, 10_000);
    assert_eq!(bal(&t, &t.sponsor), 900 * USDC);
    let p = t.fund.pledge(&c, &t.donor, &5_001_300); // ₦50,013.00
    let r = t.fund.pledge_info(&p).reference.to_array();
    assert_eq!(&r[1..5], b"NFA-");
    let paid = settle_with(&t, p, facts(&t, p, 7), 1).unwrap();
    // ₦50,013 at ₦1,600/USDC, 1:1 = 31.258125 USDC.
    assert_eq!(paid, 312_581_250);
    assert_eq!(bal(&t, &t.school), paid);
    let cam = t.fund.campaign(&c);
    assert_eq!(
        (
            cam.budget,
            cam.matched_total,
            cam.naira_total_kobo,
            cam.donations
        ),
        (100 * USDC - paid, paid, 5_001_300, 1)
    );
    assert!(t.fund.pledge_info(&p).settled);
    // A settled pledge can't be settled again, even with another valid alert.
    assert_eq!(
        settle_with(&t, p, facts(&t, p, 8), 2),
        Err(Error::AlreadySettled as u32)
    );
}

#[test]
fn t7_one_alert_counts_once_across_every_consumer() {
    let t = setup();
    let c = campaign(&t, 100 * USDC, 10_000);
    let a = t.fund.pledge(&c, &t.donor, &1_000_000);
    let b = t.fund.pledge(&c, &t.donor, &1_000_000);
    settle_with(&t, a, facts(&t, a, 7), 1).unwrap();
    assert_eq!(
        settle_with(&t, b, facts(&t, b, 7), 2),
        Err(PaymentError::AlreadyUsed as u32)
    );
    // An alert already used by the escrow (same shared nullifier set) is refused too.
    let other = Address::generate(&t.env);
    t.verifier.set_consumer(&other);
    t.verifier.consume_nullifier(&other, &b32(&t.env, 55));
    assert_eq!(
        settle_with(&t, b, facts(&t, b, 55), 3),
        Err(PaymentError::AlreadyUsed as u32)
    );
    assert_eq!(bal(&t, &t.school), match_for(1_000_000, RATE, 10_000));
}

#[test]
fn t30_t9_t8_t6_wrong_recipient_amount_date_kind_or_reference_pay_nothing() {
    let t = setup();
    let c = campaign(&t, 100 * USDC, 10_000);
    let p = t.fund.pledge(&c, &t.donor, &2_000_000);
    let mut f = facts(&t, p, 7);
    f.to_hash = b32(&t.env, 66); // donor proves their own inbox's credit (self-transfer)
    assert_eq!(
        settle_with(&t, p, f, 1),
        Err(PaymentError::WrongRecipient as u32)
    );
    let mut f = facts(&t, p, 7);
    f.amount_kobo += 100;
    assert_eq!(
        settle_with(&t, p, f, 2),
        Err(PaymentError::WrongAmount as u32)
    );
    let mut f = facts(&t, p, 7);
    f.timestamp = T0 - 1; // a transfer from before the pledge
    assert_eq!(settle_with(&t, p, f, 3), Err(PaymentError::TooEarly as u32));
    let mut f = facts(&t, p, 7);
    f.kind = AlertKind::Debit; // the donor's own debit alert isn't proof the school got it
    assert_eq!(
        settle_with(&t, p, f, 4),
        Err(PaymentError::WrongKind as u32)
    );
    let mut f = facts(&t, p, 7);
    f.key_hash = b32(&t.env, 77); // a key the registry doesn't list
    assert_eq!(
        settle_with(&t, p, f, 5),
        Err(PaymentError::KeyNotValid as u32)
    );
    let mut f = facts(&t, p, 7);
    f.reference = b32(&t.env, 4);
    assert_eq!(
        settle_with(&t, p, f, 6),
        Err(PaymentError::WrongReference as u32)
    );
    // A truncated narration (zero reference) is fine: the exact amount is the primary match.
    let mut f = facts(&t, p, 7);
    f.reference = b32(&t.env, 0);
    assert!(settle_with(&t, p, f, 7).is_ok());
    assert_eq!(bal(&t, &t.school), match_for(2_000_000, RATE, 10_000));
}

#[test]
fn matching_is_capped_by_the_budget_then_stops() {
    let t = setup();
    let c = campaign(&t, 10 * USDC, 5_000); // 50% match, 10 USDC budget
    let a = t.fund.pledge(&c, &t.donor, &16_000_000); // ₦160,000 → 100 USDC × 50% = 50 USDC, capped to 10
    assert_eq!(settle_with(&t, a, facts(&t, a, 7), 1).unwrap(), 10 * USDC);
    assert_eq!(t.fund.campaign(&c).budget, 0);
    assert_eq!(
        t.fund.try_pledge(&c, &t.donor, &100_000),
        Err(Ok(Error::NoBudgetLeft))
    );
    t.fund.top_up(&c, &t.sponsor, &(5 * USDC));
    let b = t.fund.pledge(&c, &t.donor, &160_000); // ₦1,600 → 0.5 USDC
    assert_eq!(settle_with(&t, b, facts(&t, b, 8), 2).unwrap(), USDC / 2);
    // Conservation: everything that left the sponsor is in the school or still in the fund.
    assert_eq!(
        bal(&t, &t.sponsor) + bal(&t, &t.school) + bal(&t, &t.fund.address),
        1_000 * USDC
    );
}

#[test]
fn deadline_grace_and_refund_to_the_sponsor() {
    let t = setup();
    let c = campaign(&t, 20 * USDC, 10_000);
    let p = t.fund.pledge(&c, &t.donor, &800_000);
    t.env.ledger().with_mut(|l| l.timestamp = T0 + 7 * DAY + 1);
    assert_eq!(
        t.fund.try_pledge(&c, &t.donor, &800_000),
        Err(Ok(Error::CampaignEnded))
    );
    // A donation made before the deadline can still be proven during the grace period.
    assert_eq!(settle_with(&t, p, facts(&t, p, 7), 1).unwrap(), 5 * USDC);
    assert_eq!(t.fund.try_close(&c), Err(Ok(Error::CampaignNotEnded)));
    t.env
        .ledger()
        .with_mut(|l| l.timestamp = T0 + 7 * DAY + SETTLE_GRACE + 1);
    assert_eq!(t.fund.close(&c), 15 * USDC);
    assert_eq!(bal(&t, &t.sponsor), 995 * USDC);
    assert_eq!(t.fund.try_close(&c), Err(Ok(Error::CampaignEnded)));
}

#[test]
fn campaigns_must_bind_the_beneficiary_and_be_well_formed() {
    let t = setup();
    let mut r = recipient(&t.env);
    r.email_hash = b32(&t.env, 0);
    let title = String::from_str(&t.env, "x");
    assert_eq!(
        t.fund.try_create_campaign(
            &t.sponsor,
            &t.school,
            &r,
            &t.token,
            &title,
            &RATE,
            &10_000,
            &USDC,
            &(T0 + DAY)
        ),
        Err(Ok(Error::RecipientNotBound))
    );
    let r = recipient(&t.env);
    assert_eq!(
        t.fund.try_create_campaign(
            &t.sponsor,
            &t.school,
            &r,
            &t.token,
            &title,
            &0,
            &10_000,
            &USDC,
            &(T0 + DAY)
        ),
        Err(Ok(Error::BadRate))
    );
    assert_eq!(
        t.fund.try_create_campaign(
            &t.sponsor,
            &t.school,
            &r,
            &t.token,
            &title,
            &RATE,
            &10_000,
            &0,
            &(T0 + DAY)
        ),
        Err(Ok(Error::BadAmount))
    );
    assert_eq!(
        t.fund.try_create_campaign(
            &t.sponsor, &t.school, &r, &t.token, &title, &RATE, &10_000, &USDC, &T0
        ),
        Err(Ok(Error::BadDeadline))
    );
    let c = campaign(&t, USDC, 10_000);
    assert_eq!(
        t.fund.try_pledge(&c, &t.donor, &99),
        Err(Ok(Error::BadAmount))
    );
    assert_eq!(
        t.fund.try_pledge(&9, &t.donor, &1_000),
        Err(Ok(Error::CampaignNotFound))
    );
}

#[test]
fn a_contract_not_allowlisted_on_the_verifier_cannot_pay_out() {
    let t = setup();
    // A second fund on the same verifier and registry that the verifier admin never approved.
    let rogue_id = t.env.register(
        NfaMatchFund,
        (t.verifier.address.clone(), Address::generate(&t.env)),
    );
    let rogue = NfaMatchFundClient::new(&t.env, &rogue_id);
    rogue.create_campaign(
        &t.sponsor,
        &t.school,
        &recipient(&t.env),
        &t.token,
        &String::from_str(&t.env, "rogue"),
        &RATE,
        &10_000,
        &USDC,
        &(T0 + DAY),
    );
    assert_eq!(
        t.verifier.try_consume_nullifier(&rogue_id, &b32(&t.env, 1)),
        Err(Ok(VerifierError::NotAConsumer))
    );
    assert!(!t.verifier.is_nullifier_used(&b32(&t.env, 1)));
}

// ------------------------------------------------- real proof, real verifier

const VK: &[u8] = include_bytes!("../../fixtures/testbank_credit/vk");
const PROOF: &[u8] = include_bytes!("../../fixtures/testbank_credit/proof");
const PUBLIC_INPUTS: &[u8] = include_bytes!("../../fixtures/testbank_credit/public_inputs");

#[test]
fn real_testbank_proof_settles_a_pledge_through_the_real_verifier() {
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

    let fund_id = env.register(NfaMatchFund, (verifier_id.clone(), registry_id));
    let fund = NfaMatchFundClient::new(&env, &fund_id);
    let sponsor = Address::generate(&env);
    let school = Address::generate(&env);
    StellarAssetClient::new(&env, &token).mint(&sponsor, &(100 * USDC));
    let recipient = BankRecipient {
        bank_id: bank(),
        email_hash: pi[3].clone(),
        last4: 3456,
    };
    let c = fund.create_campaign(
        &sponsor,
        &school,
        &recipient,
        &token,
        &String::from_str(&env, "Demo"),
        &RATE,
        &10_000,
        &(50 * USDC),
        &(fixture_time + DAY),
    );
    let p = fund.pledge(&c, &Address::generate(&env), &5_001_300);
    // The fixture alert's narration is NFA-7F3K2Q; give the pledge that reference.
    env.as_contract(&fund_id, || {
        let mut pl: Pledge = env.storage().persistent().get(&Key::Pledge(p)).unwrap();
        let mut r = [0u8; 32];
        r[1..11].copy_from_slice(b"NFA-7F3K2Q");
        pl.reference = BytesN::from_array(&env, &r);
        env.storage().persistent().set(&Key::Pledge(p), &pl);
    });
    env.ledger().with_mut(|l| l.timestamp = fixture_time + 30);
    let proof = Bytes::from_slice(&env, PROOF);

    // Until the verifier admin allowlists the fund, a valid proof still can't pay out.
    assert_eq!(
        fund.try_settle(&p, &circuit, &proof, &inputs),
        Err(Ok(Error::NotAConsumer))
    );
    assert_eq!(TokenClient::new(&env, &token).balance(&school), 0);
    verifier.set_consumer(&fund_id, &true);

    env.cost_estimate().budget().reset_default();
    let paid = fund.settle(&p, &circuit, &proof, &inputs);
    let (cpu, mem) = (
        env.cost_estimate().budget().cpu_instruction_cost(),
        env.cost_estimate().budget().memory_bytes_cost(),
    );
    std::println!("BENCH match_fund.settle (verify + registry + nullifier + transfer): cpu_insns={cpu} mem_bytes={mem}");
    assert!(cpu < 400_000_000 && mem < 41_943_040);
    assert_eq!(paid, 312_581_250);
    assert_eq!(TokenClient::new(&env, &token).balance(&school), paid);
    assert!(verifier.is_nullifier_used(&pi[4]));
}

#[test]
fn match_for_rounds_once_not_twice() {
    // ₦25,000 at ₦1,600/USDC, 1:1 = 15.625 USDC exactly.
    assert_eq!(match_for(2_500_000, 160_000, 10_000), 156_250_000);
    // 1 kobo at rate 7, 150% match: 1e7 * 15000 / 70000 = 2,142,857.14 -> 2,142,857.
    // Dividing first (Scout: divide-before-multiply) rounded twice and lost a stroop.
    assert_eq!(match_for(1, 7, 15_000), 2_142_857);
    assert_eq!((UNIT / 7) * 15_000 / 10_000, 2_142_856);
}
