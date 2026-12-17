#![no_std]
//! # nfa-attest: proof of naira payment for any platform
//!
//! A P2P platform, an OTC desk or a wallet keeps its users, its order book and its own
//! escrow. What it can't do alone is know, without trusting a screenshot or a support agent,
//! that the naira for an order really arrived. This contract is that check, as a public
//! service that holds no funds:
//!
//! 1. The platform opens an order (`open_order`, signed by the platform's Stellar key):
//!    which bank, whose inbox and account must be credited, and how much. The contract can
//!    pick a unique amount (base + ₦1–999), like the NFA escrow does.
//! 2. The buyer pays at their bank. The merchant's bank emails a DKIM-signed alert.
//! 3. Anyone, usually the merchant's Teller, submits a zero-knowledge proof of that alert
//!    (`submit_proof`). [`nfa_interface::verify_naira_payment`] checks it against the order.
//! 4. The order becomes `Verified` and `payment_verified` is emitted. The platform releases
//!    from its own escrow when it sees that event (directly, or through the NFA API webhook).
//!
//! What a platform gets that it can't build on its own:
//! - **One alert, one payment, across every platform.** The alert's nullifier is consumed in
//!   the shared `nfa-verifier` set, which the NFA escrow and match fund use too. A real alert
//!   that verified an order here can't verify a second order, on this platform or any other.
//! - **One open amount per recipient, across every platform.** While an order to a merchant
//!   for ₦50,248 is open, no other platform can open one to the same merchant for the same
//!   amount, so an alert can't be steered to a look-alike order (T36, across platforms).
//! - **A public record** anyone can check: which order, which bank, how much, when.
use nfa_interface::{
    verify_naira_payment, AlertKind, Expected, PaymentError, VerifierClient, VerifierError,
};
use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, panic_with_error,
    xdr::ToXdr, Address, Bytes, BytesN, Env, Symbol, Vec,
};

const DAY_LEDGERS: u32 = 17_280;
const TTL_THRESHOLD: u32 = 30 * DAY_LEDGERS;
const TTL_EXTEND: u32 = 120 * DAY_LEDGERS;
/// ₦1 to ₦10,000,000 per order.
const MIN_KOBO: u64 = 100;
const MAX_KOBO: u64 = 1_000_000_000;
/// Orders stay open between 10 minutes and 7 days.
pub const MIN_EXPIRY: u64 = 600;
pub const MAX_EXPIRY: u64 = 7 * 24 * 3600;
const AMOUNT_ATTEMPTS: u32 = 16;
const REF_ALPHABET: &[u8; 30] = b"ABCDEFGHJKMNPQRSTVWXYZ23456789";

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    OrderNotFound = 1,
    /// This platform already used this order id.
    OrderExists = 2,
    /// The order was already verified or cancelled.
    NotOpen = 3,
    /// The order's deadline passed before a proof arrived.
    Expired = 4,
    BadAmount = 5,
    BadExpiry = 6,
    /// Another open order (on any platform) pays the same recipient the same amount.
    AmountInUse = 7,
    /// 16 random offsets were all taken by open orders to this recipient.
    NoFreeAmount = 8,
    /// This contract isn't allowlisted as a nullifier consumer on nfa-verifier yet.
    NotAConsumer = 9,
    NotConfigured = 10,
    /// The order names neither an alert inbox nor account digits, so no proof could bind it.
    RecipientNotBound = 11,
    /// No verification is recorded for this order (yet).
    NotVerified = 12,
}

/// What a platform asks the contract to watch for.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct OrderTerms {
    /// Bank of the account that receives the naira (a registry bank id, e.g. TESTBANK).
    pub bank_id: Symbol,
    /// Poseidon2(recipient's alert address, recipient's salt), as the merchant committed it.
    /// Zero for banks whose template binds by account digits instead (BodyAccount).
    pub recipient_email_hash: BytesN<32>,
    /// Recipient account's last 4 digits.
    pub recipient_last4: u32,
    /// The amount in kobo. With `add_offset`, the base the contract adds ₦1–999 to.
    pub amount_kobo: u64,
    /// True: the contract picks a unique amount (recommended). False: `amount_kobo` exactly,
    /// refused with `AmountInUse` if another open order to this recipient has it.
    pub add_offset: bool,
    /// Seconds until the order stops accepting proofs.
    pub expires_in: u64,
}

#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum OrderStatus {
    Open = 0,
    Verified = 1,
    Cancelled = 2,
}

/// What the proof established, kept on the order.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Verification {
    pub circuit_id: Symbol,
    /// Hash of the alert's DKIM signature: the alert can't be used again anywhere.
    pub nullifier: BytesN<32>,
    /// From the alert's signed Date header.
    pub alert_time: u64,
    pub verified_at: u64,
    /// Salted hash of the payer's name as the bank printed it (zero if the template has none).
    /// A platform with KYC can compare it to its buyer's verified name.
    pub sender_name_hash: BytesN<32>,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Order {
    pub platform: Address,
    pub order_id: BytesN<32>,
    pub bank_id: Symbol,
    pub recipient_email_hash: BytesN<32>,
    pub recipient_last4: u32,
    /// The exact amount the buyer must send.
    pub amount_kobo: u64,
    /// `NFA-XXXXXX` the buyer may type as narration; checked only when the alert shows one.
    pub reference: BytesN<32>,
    pub created_at: u64,
    pub expires_at: u64,
    pub status: OrderStatus,
}

#[contracttype]
#[derive(Clone, Debug, Default, Eq, PartialEq)]
pub struct Stats {
    pub opened: u64,
    pub verified: u64,
    pub cancelled: u64,
    pub verified_kobo: u64,
}

#[contracttype]
enum Key {
    Verifier,
    Registry,
    Order(Address, BytesN<32>),
    Verification(Address, BytesN<32>),
    /// sha256(bank, inbox hash, last4) + amount -> the open order holding that amount.
    OpenAmount(BytesN<32>, u64),
    Stats(Address),
    Totals,
}

#[contractevent(topics = ["order_opened"])]
pub struct OrderOpened {
    #[topic]
    pub platform: Address,
    #[topic]
    pub order_id: BytesN<32>,
    pub bank_id: Symbol,
    pub amount_kobo: u64,
    pub reference: BytesN<32>,
    pub expires_at: u64,
}

#[contractevent(topics = ["payment_verified"])]
pub struct PaymentVerified {
    #[topic]
    pub platform: Address,
    #[topic]
    pub order_id: BytesN<32>,
    pub bank_id: Symbol,
    pub amount_kobo: u64,
    pub nullifier: BytesN<32>,
    pub alert_time: u64,
}

#[contractevent(topics = ["order_cancelled"])]
pub struct OrderCancelled {
    #[topic]
    pub platform: Address,
    #[topic]
    pub order_id: BytesN<32>,
}

fn now(env: &Env) -> u64 {
    env.ledger().timestamp()
}

fn is_zero(b: &BytesN<32>) -> bool {
    b.to_array() == [0u8; 32]
}

fn bump(env: &Env, k: &Key) {
    env.storage()
        .persistent()
        .extend_ttl(k, TTL_THRESHOLD, TTL_EXTEND);
}

fn load(env: &Env, platform: &Address, order_id: &BytesN<32>) -> Result<Order, Error> {
    env.storage()
        .persistent()
        .get(&Key::Order(platform.clone(), order_id.clone()))
        .ok_or(Error::OrderNotFound)
}

fn save(env: &Env, o: &Order) {
    let k = Key::Order(o.platform.clone(), o.order_id.clone());
    env.storage().persistent().set(&k, o);
    bump(env, &k);
}

/// One identity per naira recipient, whichever platform the order comes from.
fn recipient_key(env: &Env, bank_id: &Symbol, email_hash: &BytesN<32>, last4: u32) -> BytesN<32> {
    let mut b = Bytes::from_slice(env, b"nfa-attest-recipient");
    b.append(&bank_id.clone().to_xdr(env));
    b.extend_from_array(&email_hash.to_array());
    b.extend_from_array(&last4.to_be_bytes());
    env.crypto().sha256(&b).into()
}

/// True if `amount` to `rk` is held by an order that is still open and not yet expired.
fn amount_taken(env: &Env, rk: &BytesN<32>, amount: u64) -> bool {
    let holder: Option<(Address, BytesN<32>)> = env
        .storage()
        .persistent()
        .get(&Key::OpenAmount(rk.clone(), amount));
    match holder {
        None => false,
        Some((p, id)) => match load(env, &p, &id) {
            Ok(o) => o.status == OrderStatus::Open && now(env) <= o.expires_at,
            Err(_) => false,
        },
    }
}

/// Seeds the PRNG from the order's identity, so simulation and execution draw the same
/// amount and reference (the amount is part of a storage key; see the escrow's note).
fn seed_for_order(env: &Env, platform: &Address, order_id: &BytesN<32>) {
    let mut b = Bytes::from_slice(env, b"nfa-attest-order");
    b.append(&platform.clone().to_xdr(env));
    b.extend_from_array(&order_id.to_array());
    let seed: BytesN<32> = env.crypto().sha256(&b).into();
    env.prng().seed(seed.into());
}

fn new_reference(env: &Env) -> BytesN<32> {
    let mut r = [0u8; 32];
    r[1..5].copy_from_slice(b"NFA-");
    for i in 0..6 {
        let idx: u64 = env.prng().gen_range(0..REF_ALPHABET.len() as u64);
        r[5 + i] = REF_ALPHABET[idx as usize];
    }
    BytesN::from_array(env, &r)
}

fn bump_stats(env: &Env, platform: &Address, f: impl Fn(&mut Stats)) {
    for k in [Key::Stats(platform.clone()), Key::Totals] {
        let mut s: Stats = env.storage().persistent().get(&k).unwrap_or_default();
        f(&mut s);
        env.storage().persistent().set(&k, &s);
        bump(env, &k);
    }
}

#[contract]
pub struct NfaAttest;

#[contractimpl]
impl NfaAttest {
    /// `verifier` and `registry` are fixed for the life of the contract: no admin can point
    /// it at a friendlier verifier later. It has no admin at all.
    pub fn __constructor(env: Env, verifier: Address, registry: Address) {
        env.storage().instance().set(&Key::Verifier, &verifier);
        env.storage().instance().set(&Key::Registry, &registry);
    }

    /// Opens an order for `platform`. Only the platform's key can open its orders, so its
    /// order ids, terms and statistics are its own. Returns the order with the exact amount
    /// (and an optional `NFA-XXXXXX` narration) to show the buyer.
    pub fn open_order(
        env: Env,
        platform: Address,
        order_id: BytesN<32>,
        terms: OrderTerms,
    ) -> Result<Order, Error> {
        platform.require_auth();
        if !(MIN_KOBO..=MAX_KOBO).contains(&terms.amount_kobo) {
            return Err(Error::BadAmount);
        }
        if !(MIN_EXPIRY..=MAX_EXPIRY).contains(&terms.expires_in) {
            return Err(Error::BadExpiry);
        }
        if is_zero(&terms.recipient_email_hash) && terms.recipient_last4 == 0 {
            return Err(Error::RecipientNotBound);
        }
        if env
            .storage()
            .persistent()
            .has(&Key::Order(platform.clone(), order_id.clone()))
        {
            return Err(Error::OrderExists);
        }
        seed_for_order(&env, &platform, &order_id);
        let rk = recipient_key(
            &env,
            &terms.bank_id,
            &terms.recipient_email_hash,
            terms.recipient_last4,
        );
        let amount = if terms.add_offset {
            let base_naira = terms.amount_kobo / 100;
            let mut picked = None;
            for _ in 0..AMOUNT_ATTEMPTS {
                let offset: u64 = env.prng().gen_range(1..=999);
                let kobo = (base_naira + offset) * 100;
                if kobo <= MAX_KOBO && !amount_taken(&env, &rk, kobo) {
                    picked = Some(kobo);
                    break;
                }
            }
            picked.ok_or(Error::NoFreeAmount)?
        } else {
            if amount_taken(&env, &rk, terms.amount_kobo) {
                return Err(Error::AmountInUse);
            }
            terms.amount_kobo
        };
        let t = now(&env);
        let order = Order {
            platform: platform.clone(),
            order_id: order_id.clone(),
            bank_id: terms.bank_id.clone(),
            recipient_email_hash: terms.recipient_email_hash,
            recipient_last4: terms.recipient_last4,
            amount_kobo: amount,
            reference: new_reference(&env),
            created_at: t,
            expires_at: t + terms.expires_in,
            status: OrderStatus::Open,
        };
        save(&env, &order);
        let ak = Key::OpenAmount(rk, amount);
        env.storage()
            .persistent()
            .set(&ak, &(platform.clone(), order_id.clone()));
        bump(&env, &ak);
        bump_stats(&env, &platform, |s| s.opened += 1);
        OrderOpened {
            platform,
            order_id,
            bank_id: terms.bank_id,
            amount_kobo: amount,
            reference: order.reference.clone(),
            expires_at: order.expires_at,
        }
        .publish(&env);
        Ok(order)
    }

    /// Verifies a proof of the recipient's credit alert against the order. Anyone may submit
    /// it: the proof alone decides, and the result is fixed to this order. Bad proofs revert
    /// with the `PaymentError` code (101–110) saying which check failed.
    pub fn submit_proof(
        env: Env,
        platform: Address,
        order_id: BytesN<32>,
        circuit_id: Symbol,
        proof: Bytes,
        public_inputs: Vec<BytesN<32>>,
    ) -> Result<Verification, Error> {
        let mut o = load(&env, &platform, &order_id)?;
        if o.status != OrderStatus::Open {
            return Err(Error::NotOpen);
        }
        if now(&env) > o.expires_at {
            return Err(Error::Expired);
        }
        let verifier: Address = env
            .storage()
            .instance()
            .get(&Key::Verifier)
            .ok_or(Error::NotConfigured)?;
        let registry: Address = env
            .storage()
            .instance()
            .get(&Key::Registry)
            .ok_or(Error::NotConfigured)?;
        let expected = Expected {
            bank_id: o.bank_id.clone(),
            kind: AlertKind::Credit,
            amount_kobo: o.amount_kobo,
            not_before: o.created_at,
            recipient_email_hash: if is_zero(&o.recipient_email_hash) {
                None
            } else {
                Some(o.recipient_email_hash.clone())
            },
            recipient_last4: o.recipient_last4,
            recipient_name_hash: None,
            reference: o.reference.clone(),
        };
        let facts = match verify_naira_payment(
            &env,
            &verifier,
            &registry,
            &circuit_id,
            &proof,
            &public_inputs,
            &expected,
        ) {
            Ok(f) => f,
            Err(e) => panic_with_error!(&env, e),
        };
        let v = Verification {
            circuit_id,
            nullifier: facts.nullifier.clone(),
            alert_time: facts.timestamp,
            verified_at: now(&env),
            sender_name_hash: facts.sender_name_hash,
        };
        // State first, then the external call (T24).
        o.status = OrderStatus::Verified;
        save(&env, &o);
        let vk = Key::Verification(platform.clone(), order_id.clone());
        env.storage().persistent().set(&vk, &v);
        bump(&env, &vk);
        let rk = recipient_key(&env, &o.bank_id, &o.recipient_email_hash, o.recipient_last4);
        env.storage()
            .persistent()
            .remove(&Key::OpenAmount(rk, o.amount_kobo));
        let amount = o.amount_kobo;
        bump_stats(&env, &platform, |s| {
            s.verified += 1;
            s.verified_kobo += amount;
        });
        // Global: the same alert can't also verify another order, settle an escrow deal or a pledge.
        match VerifierClient::new(&env, &verifier)
            .try_consume_nullifier(&env.current_contract_address(), &facts.nullifier)
        {
            Ok(Ok(())) => {}
            Err(Ok(VerifierError::NotAConsumer)) => return Err(Error::NotAConsumer),
            _ => panic_with_error!(&env, PaymentError::AlreadyUsed),
        }
        PaymentVerified {
            platform,
            order_id,
            bank_id: o.bank_id,
            amount_kobo: amount,
            nullifier: facts.nullifier,
            alert_time: facts.timestamp,
        }
        .publish(&env);
        Ok(v)
    }

    /// The platform withdraws an order it no longer needs (the buyer cancelled, or the
    /// platform settled it another way). Frees its amount for other orders at once.
    pub fn cancel_order(env: Env, platform: Address, order_id: BytesN<32>) -> Result<(), Error> {
        platform.require_auth();
        let mut o = load(&env, &platform, &order_id)?;
        if o.status != OrderStatus::Open {
            return Err(Error::NotOpen);
        }
        o.status = OrderStatus::Cancelled;
        save(&env, &o);
        let rk = recipient_key(&env, &o.bank_id, &o.recipient_email_hash, o.recipient_last4);
        let ak = Key::OpenAmount(rk, o.amount_kobo);
        let holder: Option<(Address, BytesN<32>)> = env.storage().persistent().get(&ak);
        if holder == Some((platform.clone(), order_id.clone())) {
            env.storage().persistent().remove(&ak);
        }
        bump_stats(&env, &platform, |s| s.cancelled += 1);
        OrderCancelled { platform, order_id }.publish(&env);
        Ok(())
    }

    pub fn order(env: Env, platform: Address, order_id: BytesN<32>) -> Result<Order, Error> {
        load(&env, &platform, &order_id)
    }

    /// The open, unexpired order (on any platform) waiting for exactly `amount_kobo` to this
    /// recipient. The merchant's Teller calls it with the amount from an incoming alert to find
    /// which order to prove; the uniqueness index guarantees there is at most one.
    pub fn order_for_amount(
        env: Env,
        bank_id: Symbol,
        recipient_email_hash: BytesN<32>,
        recipient_last4: u32,
        amount_kobo: u64,
    ) -> Option<Order> {
        let rk = recipient_key(&env, &bank_id, &recipient_email_hash, recipient_last4);
        if !amount_taken(&env, &rk, amount_kobo) {
            return None;
        }
        let (p, id): (Address, BytesN<32>) = env
            .storage()
            .persistent()
            .get(&Key::OpenAmount(rk, amount_kobo))?;
        load(&env, &p, &id).ok()
    }

    /// What the proof established, once the order is verified.
    pub fn verification(
        env: Env,
        platform: Address,
        order_id: BytesN<32>,
    ) -> Result<Verification, Error> {
        env.storage()
            .persistent()
            .get(&Key::Verification(platform, order_id))
            .ok_or(Error::NotVerified)
    }

    /// The one call a platform's release logic needs.
    pub fn is_verified(env: Env, platform: Address, order_id: BytesN<32>) -> bool {
        matches!(load(&env, &platform, &order_id), Ok(o) if o.status == OrderStatus::Verified)
    }

    pub fn platform_stats(env: Env, platform: Address) -> Stats {
        env.storage()
            .persistent()
            .get(&Key::Stats(platform))
            .unwrap_or_default()
    }

    pub fn totals(env: Env) -> Stats {
        env.storage()
            .persistent()
            .get(&Key::Totals)
            .unwrap_or_default()
    }

    pub fn verifier(env: Env) -> Option<Address> {
        env.storage().instance().get(&Key::Verifier)
    }

    pub fn registry(env: Env) -> Option<Address> {
        env.storage().instance().get(&Key::Registry)
    }
}

#[cfg(test)]
mod test;
