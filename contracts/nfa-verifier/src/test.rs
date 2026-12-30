extern crate std;

use super::*;
use nfa_interface::VerifierError;
use soroban_sdk::{
    symbol_short,
    testutils::{Address as _, Ledger},
    Address, Bytes, BytesN, Env, Vec,
};

const VK: &[u8] = include_bytes!("../../fixtures/testbank_credit/vk");
const PROOF: &[u8] = include_bytes!("../../fixtures/testbank_credit/proof");
const PUBLIC_INPUTS: &[u8] = include_bytes!("../../fixtures/testbank_credit/public_inputs");
const TIMELOCK: u64 = 3600;

fn inputs(env: &Env, raw: &[u8]) -> Vec<BytesN<32>> {
    let mut v = Vec::new(env);
    for chunk in raw.chunks(32) {
        let mut a = [0u8; 32];
        a.copy_from_slice(chunk);
        v.push_back(BytesN::from_array(env, &a));
    }
    v
}

struct Setup<'a> {
    env: Env,
    client: NfaVerifierClient<'a>,
}

fn setup() -> Setup<'static> {
    let env = Env::default();
    env.mock_all_auths();
    env.cost_estimate().budget().reset_unlimited();
    let admin = Address::generate(&env);
    let id = env.register(NfaVerifier, (admin, TIMELOCK));
    let client = NfaVerifierClient::new(&env, &id);
    Setup { env, client }
}

fn register(s: &Setup) {
    let pid = s.client.propose_circuit(
        &symbol_short!("tb_credit"),
        &symbol_short!("TESTBANK"),
        &AlertKind::Credit,
        &BindingMethod::ToAddress,
        &ProofSystem::UltraHonkKeccakZk,
        &Bytes::from_slice(&s.env, VK),
    );
    s.env.ledger().with_mut(|l| l.timestamp += TIMELOCK);
    s.client.execute_circuit(&pid);
}

#[test]
fn timelock_blocks_early_activation() {
    let s = setup();
    let pid = s.client.propose_circuit(
        &symbol_short!("tb_credit"),
        &symbol_short!("TESTBANK"),
        &AlertKind::Credit,
        &BindingMethod::ToAddress,
        &ProofSystem::UltraHonkKeccakZk,
        &Bytes::from_slice(&s.env, VK),
    );
    assert_eq!(
        s.client.try_execute_circuit(&pid),
        Err(Ok(VerifierError::TimelockNotElapsed))
    );
    assert_eq!(
        s.client.try_circuit(&symbol_short!("tb_credit")),
        Err(Ok(VerifierError::UnknownCircuit))
    );
    s.env.ledger().with_mut(|l| l.timestamp += TIMELOCK);
    s.client.execute_circuit(&pid);
    assert_eq!(
        s.client.circuit(&symbol_short!("tb_credit")).bank_id,
        symbol_short!("TESTBANK")
    );
}

#[test]
fn rejects_a_malformed_verification_key() {
    let s = setup();
    let bad = Bytes::from_slice(&s.env, &VK[..100]);
    let r = s.client.try_propose_circuit(
        &symbol_short!("x"),
        &symbol_short!("TESTBANK"),
        &AlertKind::Credit,
        &BindingMethod::ToAddress,
        &ProofSystem::UltraHonkKeccakZk,
        &bad,
    );
    assert_eq!(r, Err(Ok(VerifierError::InvalidVerificationKey)));
}

#[test]
fn verifies_a_real_testbank_alert_proof() {
    let s = setup();
    register(&s);
    let facts = s.client.verify(
        &symbol_short!("tb_credit"),
        &Bytes::from_slice(&s.env, PROOF),
        &inputs(&s.env, PUBLIC_INPUTS),
    );
    assert_eq!(facts.kind, AlertKind::Credit);
    assert_eq!(facts.binding, BindingMethod::ToAddress);
    assert_eq!(facts.bank_id, symbol_short!("TESTBANK"));
    assert_eq!(facts.amount_kobo, 5_001_300);
    assert_eq!(facts.account_last4, 3456);
    assert_eq!(facts.timestamp, 1_797_354_000); // 2026-12-15T17:00:00Z
    let mut r = [0u8; 32];
    r[1..11].copy_from_slice(b"NFA-7F3K2Q");
    assert_eq!(facts.reference.to_array(), r);
}

#[test]
fn records_the_proof_system_and_rejects_a_mislabelled_one() {
    let s = setup();
    register(&s);
    assert_eq!(
        s.client.circuit(&symbol_short!("tb_credit")).proof_system,
        ProofSystem::UltraHonkKeccakZk
    );
    // The same zero-knowledge key registered as the non-hiding flavour must not verify the
    // zero-knowledge proof: the flavour is part of what the timelocked registration fixes.
    let pid = s.client.propose_circuit(
        &symbol_short!("tb_nonzk"),
        &symbol_short!("TESTBANK"),
        &AlertKind::Credit,
        &BindingMethod::ToAddress,
        &ProofSystem::UltraHonkKeccak,
        &Bytes::from_slice(&s.env, VK),
    );
    s.env.ledger().with_mut(|l| l.timestamp += TIMELOCK);
    s.client.execute_circuit(&pid);
    let r = s.client.try_verify(
        &symbol_short!("tb_nonzk"),
        &Bytes::from_slice(&s.env, PROOF),
        &inputs(&s.env, PUBLIC_INPUTS),
    );
    assert!(r.is_err());
}

#[test]
fn t9_rejects_a_proof_with_an_edited_amount() {
    let s = setup();
    register(&s);
    let mut pi = PUBLIC_INPUTS.to_vec();
    pi[6 * 32 + 31] ^= 1; // amount_kobo
    let r = s.client.try_verify(
        &symbol_short!("tb_credit"),
        &Bytes::from_slice(&s.env, PROOF),
        &inputs(&s.env, &pi),
    );
    assert_eq!(r, Err(Ok(VerifierError::InvalidProof)));
}

#[test]
fn rejects_a_tampered_proof() {
    let s = setup();
    register(&s);
    let mut proof = PROOF.to_vec();
    proof[1000] ^= 1;
    let r = s.client.try_verify(
        &symbol_short!("tb_credit"),
        &Bytes::from_slice(&s.env, &proof),
        &inputs(&s.env, PUBLIC_INPUTS),
    );
    assert!(r.is_err());
}

#[test]
fn rejects_wrong_public_input_count_and_unknown_or_revoked_circuits() {
    let s = setup();
    register(&s);
    let proof = Bytes::from_slice(&s.env, PROOF);
    let short = inputs(&s.env, &PUBLIC_INPUTS[..13 * 32]);
    assert_eq!(
        s.client
            .try_verify(&symbol_short!("tb_credit"), &proof, &short),
        Err(Ok(VerifierError::WrongPublicInputCount))
    );
    assert_eq!(
        s.client.try_verify(
            &symbol_short!("nope"),
            &proof,
            &inputs(&s.env, PUBLIC_INPUTS)
        ),
        Err(Ok(VerifierError::UnknownCircuit))
    );
    s.client.revoke_circuit(&symbol_short!("tb_credit"));
    assert_eq!(
        s.client.try_verify(
            &symbol_short!("tb_credit"),
            &proof,
            &inputs(&s.env, PUBLIC_INPUTS)
        ),
        Err(Ok(VerifierError::CircuitRevoked))
    );
}

#[test]
fn t7_nullifiers_are_global_and_single_use() {
    let s = setup();
    let consumer = Address::generate(&s.env);
    let stranger = Address::generate(&s.env);
    let n = BytesN::from_array(&s.env, &[7u8; 32]);
    assert_eq!(
        s.client.try_consume_nullifier(&consumer, &n),
        Err(Ok(VerifierError::NotAConsumer))
    );
    s.client.set_consumer(&consumer, &true);
    s.client.consume_nullifier(&consumer, &n);
    assert!(s.client.is_nullifier_used(&n));
    assert_eq!(
        s.client.try_consume_nullifier(&consumer, &n),
        Err(Ok(VerifierError::NullifierUsed))
    );
    // a non-allowlisted contract can't burn someone else's alert (front-running grief)
    let m = BytesN::from_array(&s.env, &[8u8; 32]);
    assert_eq!(
        s.client.try_consume_nullifier(&stranger, &m),
        Err(Ok(VerifierError::NotAConsumer))
    );
}

/// Budget numbers go to docs/BENCHMARKS.md. Run: cargo test -p nfa-verifier budget -- --nocapture
#[test]
fn budget_verify_testbank_credit() {
    let s = setup();
    register(&s);
    let proof = Bytes::from_slice(&s.env, PROOF);
    let pi = inputs(&s.env, PUBLIC_INPUTS);
    s.env.cost_estimate().budget().reset_unlimited();
    s.client.verify(&symbol_short!("tb_credit"), &proof, &pi);
    let cpu = s.env.cost_estimate().budget().cpu_instruction_cost();
    let mem = s.env.cost_estimate().budget().memory_bytes_cost();
    std::println!("BUDGET verify testbank_credit: cpu_insns={cpu} mem_bytes={mem}");
    // Soroban's per-transaction limit is 400M instructions; leave room for the escrow.
    assert!(cpu < 150_000_000, "verification too expensive: {cpu}");
}

#[test]
fn admin_transfer_needs_both_the_old_and_new_admin_to_sign() {
    let s = setup();
    let admin = s.client.admin();
    let next = Address::generate(&s.env);
    s.client.transfer_admin(&next);
    let signers: std::vec::Vec<Address> = s.env.auths().iter().map(|(a, _)| a.clone()).collect();
    assert!(signers.contains(&admin), "current admin signed");
    assert!(signers.contains(&next), "new admin signed");
    assert_eq!(s.client.admin(), next);
}

// GTBank's body-proof circuit (2^20 gates: RSA-1024 + SHA-256 over ~3 KB of signed body).
// The fixture is the fictional LayoutBank alert (GTBank's layout, a committed test key);
// no real email is in the repo. Regenerate: scripts layout-fixture, then prove-alert.
const GTB_VK: &[u8] = include_bytes!("../../fixtures/gtbank_credit/vk");
const GTB_PROOF: &[u8] = include_bytes!("../../fixtures/gtbank_credit/proof");
const GTB_PUBLIC_INPUTS: &[u8] = include_bytes!("../../fixtures/gtbank_credit/public_inputs");

fn register_gtbank(s: &Setup) -> Symbol {
    let id = symbol_short!("gtb_cr");
    let pid = s.client.propose_circuit(
        &id,
        &symbol_short!("GTBANK"),
        &AlertKind::Credit,
        &BindingMethod::ToAddress,
        &ProofSystem::UltraHonkKeccakZk,
        &Bytes::from_slice(&s.env, GTB_VK),
    );
    s.env.ledger().with_mut(|l| l.timestamp += TIMELOCK);
    s.client.execute_circuit(&pid);
    id
}

/// Budget numbers go to docs/BENCHMARKS.md. Run: cargo test -p nfa-verifier budget -- --nocapture
#[test]
fn budget_verify_gtbank_credit_body_proof() {
    let s = setup();
    let id = register_gtbank(&s);
    let proof = Bytes::from_slice(&s.env, GTB_PROOF);
    let pi = inputs(&s.env, GTB_PUBLIC_INPUTS);
    s.env.cost_estimate().budget().reset_unlimited();
    let facts = s.client.verify(&id, &proof, &pi);
    let cpu = s.env.cost_estimate().budget().cpu_instruction_cost();
    let mem = s.env.cost_estimate().budget().memory_bytes_cost();
    std::println!("BUDGET verify gtbank_credit: cpu_insns={cpu} mem_bytes={mem}");
    assert_eq!(facts.bank_id, symbol_short!("GTBANK"));
    assert_eq!(facts.kind, AlertKind::Credit);
    assert_eq!(facts.amount_kobo, 5_001_300);
    assert_eq!(facts.account_last4, 3456);
    assert!(cpu < 150_000_000, "verification too expensive: {cpu}");
}

// Opay's debit body-proof circuit (2^20 gates: RSA-2048 + SHA-256 over ~7 KB of signed body).
// The fixture is the fictional LayoutPay alert (Opay's rows, a committed test key); no real
// email is in the repo. Regenerate: scripts layout-fixture, then prove-alert.
const OPAY_VK: &[u8] = include_bytes!("../../fixtures/opay_debit/vk");
const OPAY_PROOF: &[u8] = include_bytes!("../../fixtures/opay_debit/proof");
const OPAY_PUBLIC_INPUTS: &[u8] = include_bytes!("../../fixtures/opay_debit/public_inputs");

fn register_opay(s: &Setup) -> Symbol {
    let id = symbol_short!("opay_db");
    let pid = s.client.propose_circuit(
        &id,
        &symbol_short!("OPAY"),
        &AlertKind::Debit,
        &BindingMethod::BodyAccount,
        &ProofSystem::UltraHonkKeccakZk,
        &Bytes::from_slice(&s.env, OPAY_VK),
    );
    s.env.ledger().with_mut(|l| l.timestamp += TIMELOCK);
    s.client.execute_circuit(&pid);
    id
}

#[test]
fn budget_verify_opay_debit_body_proof() {
    let s = setup();
    let id = register_opay(&s);
    let proof = Bytes::from_slice(&s.env, OPAY_PROOF);
    let pi = inputs(&s.env, OPAY_PUBLIC_INPUTS);
    s.env.cost_estimate().budget().reset_unlimited();
    let facts = s.client.verify(&id, &proof, &pi);
    let cpu = s.env.cost_estimate().budget().cpu_instruction_cost();
    let mem = s.env.cost_estimate().budget().memory_bytes_cost();
    std::println!("BUDGET verify opay_debit: cpu_insns={cpu} mem_bytes={mem}");
    assert_eq!(facts.bank_id, symbol_short!("OPAY"));
    assert_eq!(facts.kind, AlertKind::Debit);
    assert_eq!(facts.amount_kobo, 5_001_300);
    assert_eq!(facts.recipient_last4, 3456);
    assert_eq!(facts.account_last4, 0);
    assert_ne!(
        facts.recipient_name_hash,
        BytesN::from_array(&s.env, &[0u8; 32])
    );
    assert_ne!(
        facts.session_id_hash,
        BytesN::from_array(&s.env, &[0u8; 32])
    );
    assert!(cpu < 150_000_000, "verification too expensive: {cpu}");
}

#[test]
fn opay_proof_with_an_edited_recipient_is_rejected() {
    let s = setup();
    let id = register_opay(&s);
    let proof = Bytes::from_slice(&s.env, OPAY_PROOF);
    let mut raw = OPAY_PUBLIC_INPUTS.to_vec();
    raw[10 * 32 + 31] ^= 1; // recipient_last4
    let pi = inputs(&s.env, &raw);
    assert_eq!(
        s.client.try_verify(&id, &proof, &pi),
        Err(Ok(VerifierError::InvalidProof))
    );
}

#[test]
fn gtbank_proof_with_an_edited_amount_is_rejected() {
    let s = setup();
    let id = register_gtbank(&s);
    let proof = Bytes::from_slice(&s.env, GTB_PROOF);
    let mut raw = GTB_PUBLIC_INPUTS.to_vec();
    raw[6 * 32 + 31] ^= 1; // amount_kobo
    let pi = inputs(&s.env, &raw);
    assert_eq!(
        s.client.try_verify(&id, &proof, &pi),
        Err(Ok(VerifierError::InvalidProof))
    );
}

fn propose_tb(s: &Setup) -> u32 {
    s.client.propose_circuit(
        &symbol_short!("tb_credit"),
        &symbol_short!("TESTBANK"),
        &AlertKind::Credit,
        &BindingMethod::ToAddress,
        &ProofSystem::UltraHonkKeccakZk,
        &Bytes::from_slice(&s.env, VK),
    )
}

#[test]
fn t13_a_cancelled_proposal_never_runs() {
    let s = setup();
    let pid = propose_tb(&s);
    s.client.cancel_proposal(&pid);
    s.env.ledger().with_mut(|l| l.timestamp += TIMELOCK);
    assert_eq!(
        s.client.try_execute_circuit(&pid),
        Err(Ok(VerifierError::UnknownProposal))
    );
    assert_eq!(
        s.client.try_cancel_proposal(&pid),
        Err(Ok(VerifierError::UnknownProposal))
    );
}

#[test]
fn t13_only_the_admin_can_cancel() {
    let s = setup();
    let pid = propose_tb(&s);
    s.env.set_auths(&[]);
    assert!(s.client.try_cancel_proposal(&pid).is_err());
}

#[test]
fn t13_a_pending_proposal_cannot_undo_a_revocation() {
    let s = setup();
    register(&s);
    let pending = propose_tb(&s);
    s.client.revoke_circuit(&symbol_short!("tb_credit"));
    s.env.ledger().with_mut(|l| l.timestamp += TIMELOCK);
    assert_eq!(
        s.client.try_execute_circuit(&pending),
        Err(Ok(VerifierError::ProposalSuperseded))
    );
    // Bringing it back takes a new proposal and a full timelock.
    register(&s);
    assert_eq!(
        s.client.circuit(&symbol_short!("tb_credit")).bank_id,
        symbol_short!("TESTBANK")
    );
}

#[test]
fn t13_an_older_proposal_cannot_replace_a_newer_activation() {
    let s = setup();
    let old = propose_tb(&s);
    let new = propose_tb(&s);
    s.env.ledger().with_mut(|l| l.timestamp += TIMELOCK);
    s.client.execute_circuit(&new);
    assert_eq!(
        s.client.try_execute_circuit(&old),
        Err(Ok(VerifierError::ProposalSuperseded))
    );
}

#[test]
fn t13_changing_the_admin_voids_pending_proposals() {
    let s = setup();
    let pid = propose_tb(&s);
    s.client.transfer_admin(&Address::generate(&s.env));
    s.env.ledger().with_mut(|l| l.timestamp += TIMELOCK);
    assert_eq!(
        s.client.try_execute_circuit(&pid),
        Err(Ok(VerifierError::ProposalSuperseded))
    );
    register(&s);
}
