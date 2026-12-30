//! # nfa-interface
//!
//! Shared types and clients for No Fake Alert, plus [`verify_naira_payment`]: one call that
//! lets any Soroban contract accept a Nigerian bank transfer without trusting anyone. The
//! payment is proven from the bank's own DKIM-signed alert email, verified on-chain.
//!
//! The pieces:
//! - `nfa-verifier` checks the zero-knowledge-circuit proof (UltraHonk) and decodes what it
//!   proved into [`PaymentFacts`]. It also keeps the global nullifier set, so one alert can
//!   never pay twice, across every app that uses it.
//! - `nfa-registry` says which bank DKIM keys and domains are valid, and when.
//! - [`verify_naira_payment`] ties them together and checks the facts against what *your*
//!   contract expected (bank, amount, recipient, time).
#![no_std]

use soroban_sdk::{
    contractclient, contracterror, contracttype, Address, Bytes, BytesN, Env, Symbol, Vec,
};

/// Number of public inputs every NFA circuit exposes (circuits/lib/src/lib.nr).
pub const NUM_PUBLIC_INPUTS: u32 = 14;

/// Whether the alert says money arrived (credit) or left (debit). Fixed by the circuit
/// template, never by free text in the email.
#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum AlertKind {
    Credit = 0,
    Debit = 1,
}

/// How a template proves who was paid (CLAUDE.md 1.1a).
#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum BindingMethod {
    /// The signed `To:` header is the recipient's alert address (salted hash).
    ToAddress = 0,
    /// The signed body shows the recipient's account digits.
    BodyAccount = 1,
}

/// The proof system a circuit's verification key belongs to. Recorded per circuit so a
/// stronger system (e.g. a hash-based, post-quantum one) can be registered next to the
/// current ones through the same timelock, without changing any consumer contract.
#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum ProofSystem {
    /// UltraHonk over Keccak transcripts, non-hiding (`UltraKeccakFlavor`).
    UltraHonkKeccak = 0,
    /// UltraHonk over Keccak transcripts with zero-knowledge masking (`UltraKeccakZKFlavor`):
    /// the proof reveals nothing about the private inputs beyond the public outputs.
    UltraHonkKeccakZk = 1,
}

/// What a registered circuit proves, set when the circuit is registered (timelocked).
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct CircuitInfo {
    pub bank_id: Symbol,
    pub kind: AlertKind,
    pub binding: BindingMethod,
    pub proof_system: ProofSystem,
    /// SHA-256 of the verification key, so anyone can check which circuit is live.
    pub vk_hash: BytesN<32>,
}

/// Everything a verified proof establishes about one bank alert. Hashes are Poseidon2
/// commitments (circuits/lib/src/hash.nr); small numbers are decoded and range-checked.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PaymentFacts {
    pub circuit_id: Symbol,
    pub bank_id: Symbol,
    pub kind: AlertKind,
    pub binding: BindingMethod,
    pub key_hash: BytesN<32>,
    pub dkim_domain_hash: BytesN<32>,
    pub from_domain_hash: BytesN<32>,
    /// Poseidon2(recipient's alert address, recipient's salt). Zero for templates without ToAddress binding.
    pub to_hash: BytesN<32>,
    /// Hash of the DKIM signature: unique per email.
    pub nullifier: BytesN<32>,
    pub amount_kobo: u64,
    /// "NFA-XXXXXX" packed into a field, or zero when the narration wasn't an exact reference.
    pub reference: BytesN<32>,
    /// Credited account's last 4 digits (credit alerts).
    pub account_last4: u32,
    /// Unix time from the signed Date header.
    pub timestamp: u64,
    /// Debit only: the account the payer sent to.
    pub recipient_last4: u32,
    pub recipient_name_hash: BytesN<32>,
    pub session_id_hash: BytesN<32>,
    /// Credit only: salted hash of the payer's name as the bank printed it.
    pub sender_name_hash: BytesN<32>,
}

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum VerifierError {
    NotInitialized = 1,
    Unauthorized = 2,
    UnknownCircuit = 3,
    CircuitRevoked = 4,
    InvalidVerificationKey = 5,
    WrongPublicInputCount = 6,
    InvalidProof = 7,
    PublicInputOutOfRange = 8,
    UnknownProposal = 9,
    TimelockNotElapsed = 10,
    NotAConsumer = 11,
    NullifierUsed = 12,
    AlreadyInitialized = 13,
    /// The proposal is older than a revocation, a newer activation or a change of admin.
    ProposalSuperseded = 14,
}

#[contractclient(name = "VerifierClient")]
pub trait VerifierInterface {
    /// Verifies `proof` for `circuit_id` and decodes the public outputs. Does not consume the nullifier.
    fn verify(
        env: Env,
        circuit_id: Symbol,
        proof: Bytes,
        public_inputs: Vec<BytesN<32>>,
    ) -> Result<PaymentFacts, VerifierError>;
    /// Marks an alert as used, globally. Only allowlisted consumer contracts may call it, for themselves.
    fn consume_nullifier(
        env: Env,
        consumer: Address,
        nullifier: BytesN<32>,
    ) -> Result<(), VerifierError>;
    fn is_nullifier_used(env: Env, nullifier: BytesN<32>) -> bool;
    fn circuit(env: Env, circuit_id: Symbol) -> Result<CircuitInfo, VerifierError>;
}

#[contractclient(name = "RegistryClient")]
pub trait RegistryInterface {
    /// True if `key_hash` with both pinned domains is a live key for `bank_id` at `timestamp`
    /// and may sign alerts of `kind`.
    fn is_valid(
        env: Env,
        bank_id: Symbol,
        key_hash: BytesN<32>,
        dkim_domain_hash: BytesN<32>,
        from_domain_hash: BytesN<32>,
        timestamp: u64,
        kind: AlertKind,
    ) -> bool;
}

/// Why [`verify_naira_payment`] rejected a proof.
#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum PaymentError {
    ProofRejected = 101,
    WrongBank = 102,
    WrongKind = 103,
    KeyNotValid = 104,
    WrongAmount = 105,
    TooEarly = 106,
    RecipientNotBound = 107,
    WrongRecipient = 108,
    WrongReference = 109,
    AlreadyUsed = 110,
}

/// What the calling contract expects the bank alert to show.
#[derive(Clone, Debug)]
pub struct Expected {
    pub bank_id: Symbol,
    pub kind: AlertKind,
    /// Exact amount in kobo (unique per open deal, so it is the primary match).
    pub amount_kobo: u64,
    /// The alert must be dated at or after this (e.g. when the deal was created).
    pub not_before: u64,
    /// Salted hash of the recipient's alert address (ToAddress templates). `None` = this
    /// recipient has no alert email, so ToAddress proofs can't be accepted.
    pub recipient_email_hash: Option<BytesN<32>>,
    /// Recipient account's last 4 digits (BodyAccount credit proofs, and debit proofs).
    pub recipient_last4: u32,
    /// Salted hash of the recipient's name (debit proofs may bind by name instead of digits).
    pub recipient_name_hash: Option<BytesN<32>>,
    /// The deal reference, packed like the circuit packs it.
    pub reference: BytesN<32>,
}

fn is_zero(b: &BytesN<32>) -> bool {
    b.to_array() == [0u8; 32]
}

/// Checks a proof of a Nigerian bank alert against what the caller expected.
///
/// Order matters for clear errors, not safety: every check must pass. On success the
/// nullifier is **not** consumed: the caller does that (with its own consumer identity)
/// in the same transaction it pays out, so a failed payout can't burn the alert.
///
/// ```ignore
/// let facts = verify_naira_payment(&env, &verifier, &registry, &circuit_id, &proof, &inputs, &expected)?;
/// VerifierClient::new(&env, &verifier).consume_nullifier(&env.current_contract_address(), &facts.nullifier);
/// token.transfer(&env.current_contract_address(), &payee, &amount);
/// ```
pub fn verify_naira_payment(
    env: &Env,
    verifier: &Address,
    registry: &Address,
    circuit_id: &Symbol,
    proof: &Bytes,
    public_inputs: &Vec<BytesN<32>>,
    expected: &Expected,
) -> Result<PaymentFacts, PaymentError> {
    let v = VerifierClient::new(env, verifier);
    let facts = match v.try_verify(circuit_id, proof, public_inputs) {
        Ok(Ok(f)) => f,
        _ => return Err(PaymentError::ProofRejected),
    };
    // A debit alert comes from the payer's bank, which is often not the recipient's: an Opay
    // customer paying a GTBank account proves Opay's alert. Credits always come from the
    // recipient's own bank.
    let cross_bank = facts.bank_id != expected.bank_id;
    if cross_bank && !(facts.kind == AlertKind::Debit && expected.kind == AlertKind::Debit) {
        return Err(PaymentError::WrongBank);
    }
    if facts.kind != expected.kind {
        return Err(PaymentError::WrongKind);
    }
    if v.is_nullifier_used(&facts.nullifier) {
        return Err(PaymentError::AlreadyUsed);
    }
    let registry = RegistryClient::new(env, registry);
    if !registry.is_valid(
        &facts.bank_id,
        &facts.key_hash,
        &facts.dkim_domain_hash,
        &facts.from_domain_hash,
        &facts.timestamp,
        &facts.kind,
    ) {
        return Err(PaymentError::KeyNotValid);
    }
    if facts.amount_kobo != expected.amount_kobo {
        return Err(PaymentError::WrongAmount);
    }
    if facts.timestamp < expected.not_before {
        return Err(PaymentError::TooEarly);
    }
    check_recipient(&facts, expected, cross_bank)?;
    if !is_zero(&facts.reference) && facts.reference != expected.reference {
        return Err(PaymentError::WrongReference);
    }
    Ok(facts)
}

/// Recipient binding (T30 for credits, T31 for debits).
///
/// A debit from another bank must show **both** the recipient's last 4 digits and their name:
/// across every Nigerian bank, an account ending in the same 4 digits is easy to find or open,
/// so digits alone would let a payer prove a transfer to a friend (T31). Within one bank,
/// either one is enough, as before.
fn check_recipient(
    facts: &PaymentFacts,
    expected: &Expected,
    cross_bank: bool,
) -> Result<(), PaymentError> {
    match facts.kind {
        // A ToAddress template that also shows the credited account's digits must show the
        // right ones too (defence in depth).
        AlertKind::Credit
            if facts.account_last4 != 0 && facts.account_last4 != expected.recipient_last4 =>
        {
            Err(PaymentError::WrongRecipient)
        }
        AlertKind::Credit => match facts.binding {
            BindingMethod::ToAddress => match &expected.recipient_email_hash {
                None => Err(PaymentError::RecipientNotBound),
                Some(h) if is_zero(h) => Err(PaymentError::RecipientNotBound),
                Some(h) if *h != facts.to_hash => Err(PaymentError::WrongRecipient),
                Some(_) => Ok(()),
            },
            BindingMethod::BodyAccount => {
                if facts.account_last4 == expected.recipient_last4 {
                    Ok(())
                } else {
                    Err(PaymentError::WrongRecipient)
                }
            }
        },
        AlertKind::Debit => {
            let by_digits =
                facts.recipient_last4 != 0 && facts.recipient_last4 == expected.recipient_last4;
            let by_name = !is_zero(&facts.recipient_name_hash)
                && expected.recipient_name_hash.as_ref() == Some(&facts.recipient_name_hash);
            let shows_both = facts.recipient_last4 != 0 && !is_zero(&facts.recipient_name_hash);
            if cross_bank && !shows_both {
                Err(PaymentError::RecipientNotBound)
            } else if cross_bank {
                if by_digits && by_name {
                    Ok(())
                } else {
                    Err(PaymentError::WrongRecipient)
                }
            } else if by_digits || by_name {
                Ok(())
            } else if facts.recipient_last4 == 0 && is_zero(&facts.recipient_name_hash) {
                Err(PaymentError::RecipientNotBound)
            } else {
                Err(PaymentError::WrongRecipient)
            }
        }
    }
}

/// The two roles in a deal. The contract never needs "buyer" or "seller".
#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Party {
    /// Sends naira.
    Payer = 0,
    /// Holds the stablecoin in escrow.
    Locker = 1,
}

/// Why a dispute ended without a ruling.
#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum CloseReason {
    /// A valid credit proof arrived: the payment was just late (T29, T37).
    LateCredit = 0,
    /// The locker released manually.
    Conceded = 1,
}

/// Disputes are decided by nfa-arbitration; all money stays in the escrow.
#[contractclient(name = "ArbitrationClient")]
pub trait ArbitrationInterface {
    /// Called by the escrow when a dispute opens. `payer_bond_required` is false for
    /// liveness escalations, where nobody posts a bond (T28).
    fn open_dispute(
        env: Env,
        deal_id: u64,
        payer: Address,
        locker: Address,
        payer_bond_required: bool,
    );
    /// Called by the escrow when the payer has matched the locker's bond.
    fn bond_matched(env: Env, deal_id: u64);
    /// Called by the escrow to end a dispute without a ruling; no arbiter fee.
    fn close_dispute(env: Env, deal_id: u64, reason: CloseReason);
}

#[contractclient(name = "EscrowClient")]
pub trait EscrowInterface {
    /// Only nfa-arbitration may call this. `arbiter` is None for default rulings (no fee).
    fn apply_ruling(env: Env, deal_id: u64, winner: Party, arbiter: Option<Address>);
}
