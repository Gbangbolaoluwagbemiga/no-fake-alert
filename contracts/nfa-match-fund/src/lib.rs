#![no_std]
//! # Naira Match Fund: a second app built on `verify_naira_payment`
//!
//! A sponsor locks USDC for a beneficiary (a school, a clinic, a community project) that is
//! paid in naira at a Nigerian bank. Donors pay the beneficiary's bank account directly, in
//! naira. Every donation that a zero-knowledge proof of the beneficiary's DKIM-signed credit
//! alert shows really arrived unlocks matched USDC from the sponsor to the beneficiary's
//! Stellar address. No one has to trust a screenshot, the beneficiary or a backend.
//!
//! It exists to show that No Fake Alert is a building block: this contract knows nothing
//! about P2P trading. All bank-alert logic is one call to
//! [`nfa_interface::verify_naira_payment`], and the alert's nullifier is consumed in the
//! shared `nfa-verifier` set, so one alert can never count here *and* in the escrow.
//!
//! Flow: `create_campaign` (sponsor deposits) → `pledge` (donor gets the exact amount and a
//! reference to type as narration) → donor pays at the bank → `settle` with a credit proof
//! (anyone may submit it; the beneficiary's Teller does it automatically) → USDC to the
//! beneficiary → after the deadline, `close` returns what's left to the sponsor.
use nfa_interface::{
    verify_naira_payment, AlertKind, Expected, PaymentError, VerifierClient, VerifierError,
};
use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, panic_with_error,
    token::TokenClient, xdr::ToXdr, Address, Bytes, BytesN, Env, String, Symbol, Vec,
};

const DAY_LEDGERS: u32 = 17_280;
const TTL_THRESHOLD: u32 = 30 * DAY_LEDGERS;
const TTL_EXTEND: u32 = 120 * DAY_LEDGERS;
/// One unit of a 7-decimal Stellar asset.
const UNIT: i128 = 10_000_000;
/// Donations proven up to this long after the deadline still count (bank alerts can lag).
pub const SETTLE_GRACE: u64 = 3 * 24 * 3600;
/// ₦1 to ₦10,000,000 per pledge.
const MIN_KOBO: u64 = 100;
const MAX_KOBO: u64 = 1_000_000_000;
const REF_ALPHABET: &[u8; 30] = b"ABCDEFGHJKMNPQRSTVWXYZ23456789";

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    CampaignNotFound = 1,
    PledgeNotFound = 2,
    BadAmount = 3,
    BadRate = 4,
    BadDeadline = 5,
    CampaignEnded = 6,
    CampaignNotEnded = 7,
    AlreadySettled = 8,
    NoBudgetLeft = 9,
    RecipientNotBound = 10,
    /// This contract isn't allowlisted as a nullifier consumer on nfa-verifier yet.
    NotAConsumer = 11,
    /// The verifier or registry address is missing (never happens after the constructor).
    NotConfigured = 12,
}

/// The beneficiary's bank account, as the proof must show it. Hashes are salted by the
/// beneficiary (the same commitments an NFA merchant puts on an ad).
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct BankRecipient {
    pub bank_id: Symbol,
    /// Poseidon2(alert address, salt). Required: only the beneficiary's own credit alert counts.
    pub email_hash: BytesN<32>,
    pub last4: u32,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Campaign {
    pub sponsor: Address,
    pub beneficiary: Address,
    pub recipient: BankRecipient,
    pub asset: Address,
    pub title: String,
    /// Kobo per one whole asset unit, e.g. 160_000 = ₦1,600 per USDC.
    pub rate_kobo: i128,
    /// 10_000 = the sponsor matches 1:1 at `rate_kobo`; 5_000 = 50%.
    pub match_bps: u32,
    /// USDC still available to match.
    pub budget: i128,
    pub deadline: u64,
    pub matched_total: i128,
    pub naira_total_kobo: u64,
    pub donations: u32,
    pub closed: bool,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Pledge {
    pub campaign_id: u32,
    pub donor: Address,
    /// The exact amount the donor sends; the proof must show exactly this.
    pub amount_kobo: u64,
    /// What the donor types as narration (`NFA-XXXXXX`, the shape the circuits pack). Checked only if the alert shows it.
    pub reference: BytesN<32>,
    pub created_at: u64,
    pub settled: bool,
    pub matched: i128,
}

#[contracttype]
enum Key {
    Verifier,
    Registry,
    CampaignCount,
    Campaign(u32),
    PledgeCount,
    Pledge(u64),
}

#[contractevent(topics = ["campaign_created"])]
pub struct CampaignCreated {
    #[topic]
    pub campaign_id: u32,
    pub sponsor: Address,
    pub beneficiary: Address,
    pub budget: i128,
    pub deadline: u64,
}

#[contractevent(topics = ["pledged"])]
pub struct Pledged {
    #[topic]
    pub campaign_id: u32,
    pub pledge_id: u64,
    pub donor: Address,
    pub amount_kobo: u64,
    pub reference: BytesN<32>,
}

#[contractevent(topics = ["matched"])]
pub struct Matched {
    #[topic]
    pub campaign_id: u32,
    pub pledge_id: u64,
    pub amount_kobo: u64,
    pub usdc: i128,
    pub nullifier: BytesN<32>,
}

#[contractevent(topics = ["campaign_closed"])]
pub struct CampaignClosed {
    #[topic]
    pub campaign_id: u32,
    pub refunded: i128,
}

fn now(env: &Env) -> u64 {
    env.ledger().timestamp()
}

fn load_campaign(env: &Env, id: u32) -> Result<Campaign, Error> {
    env.storage()
        .persistent()
        .get(&Key::Campaign(id))
        .ok_or(Error::CampaignNotFound)
}

fn save_campaign(env: &Env, id: u32, c: &Campaign) {
    let k = Key::Campaign(id);
    env.storage().persistent().set(&k, c);
    env.storage()
        .persistent()
        .extend_ttl(&k, TTL_THRESHOLD, TTL_EXTEND);
}

fn load_pledge(env: &Env, id: u64) -> Result<Pledge, Error> {
    env.storage()
        .persistent()
        .get(&Key::Pledge(id))
        .ok_or(Error::PledgeNotFound)
}

fn save_pledge(env: &Env, id: u64, p: &Pledge) {
    let k = Key::Pledge(id);
    env.storage().persistent().set(&k, p);
    env.storage()
        .persistent()
        .extend_ttl(&k, TTL_THRESHOLD, TTL_EXTEND);
}

fn is_zero(b: &BytesN<32>) -> bool {
    b.to_array() == [0u8; 32]
}

/// A short reference in the only shape the circuits pack as a reference (`NFA-` + 6), byte 0 zero.
/// Seeded from the pledge's identity so simulation and execution agree (see escrow D-014).
fn reference(env: &Env, pledge_id: u64, donor: &Address) -> BytesN<32> {
    let mut b = Bytes::from_slice(env, b"nfa-match-pledge");
    b.extend_from_array(&pledge_id.to_be_bytes());
    b.append(&donor.clone().to_xdr(env));
    let seed: BytesN<32> = env.crypto().sha256(&b).into();
    env.prng().seed(seed.into());
    let mut r = [0u8; 32];
    r[1..5].copy_from_slice(b"NFA-");
    for i in 0..6 {
        let idx: u64 = env.prng().gen_range(0..REF_ALPHABET.len() as u64);
        r[5 + i] = REF_ALPHABET[idx as usize];
    }
    BytesN::from_array(env, &r)
}

/// USDC the sponsor owes for `kobo`, before the budget cap. Multiplies before dividing so
/// only the final result rounds (down). No overflow: kobo < 2^64, so the product is < 2^121.
pub fn match_for(kobo: u64, rate_kobo: i128, match_bps: u32) -> i128 {
    (kobo as i128) * UNIT * (match_bps as i128) / (rate_kobo * 10_000)
}

#[contract]
pub struct NfaMatchFund;

#[contractimpl]
impl NfaMatchFund {
    /// `verifier` and `registry` are the shared No Fake Alert contracts. This contract must
    /// be allowlisted on the verifier (`set_consumer`) to consume nullifiers.
    pub fn __constructor(env: Env, verifier: Address, registry: Address) {
        env.storage().instance().set(&Key::Verifier, &verifier);
        env.storage().instance().set(&Key::Registry, &registry);
    }

    #[allow(clippy::too_many_arguments)]
    pub fn create_campaign(
        env: Env,
        sponsor: Address,
        beneficiary: Address,
        recipient: BankRecipient,
        asset: Address,
        title: String,
        rate_kobo: i128,
        match_bps: u32,
        budget: i128,
        deadline: u64,
    ) -> Result<u32, Error> {
        sponsor.require_auth();
        if rate_kobo <= 0 || match_bps == 0 || match_bps > 100_000 {
            return Err(Error::BadRate);
        }
        if budget <= 0 {
            return Err(Error::BadAmount);
        }
        if deadline <= now(&env) {
            return Err(Error::BadDeadline);
        }
        // Without the beneficiary's alert-address commitment anyone's credit alert would do (T30).
        if is_zero(&recipient.email_hash) {
            return Err(Error::RecipientNotBound);
        }
        TokenClient::new(&env, &asset).transfer(&sponsor, env.current_contract_address(), &budget);
        let id: u32 = env
            .storage()
            .instance()
            .get(&Key::CampaignCount)
            .unwrap_or(0);
        env.storage().instance().set(&Key::CampaignCount, &(id + 1));
        env.storage()
            .instance()
            .extend_ttl(TTL_THRESHOLD, TTL_EXTEND);
        save_campaign(
            &env,
            id,
            &Campaign {
                sponsor: sponsor.clone(),
                beneficiary: beneficiary.clone(),
                recipient,
                asset,
                title,
                rate_kobo,
                match_bps,
                budget,
                deadline,
                matched_total: 0,
                naira_total_kobo: 0,
                donations: 0,
                closed: false,
            },
        );
        CampaignCreated {
            campaign_id: id,
            sponsor,
            beneficiary,
            budget,
            deadline,
        }
        .publish(&env);
        Ok(id)
    }

    /// Anyone may add to a campaign's budget.
    pub fn top_up(env: Env, campaign_id: u32, from: Address, amount: i128) -> Result<(), Error> {
        from.require_auth();
        let mut c = load_campaign(&env, campaign_id)?;
        if c.closed || now(&env) > c.deadline {
            return Err(Error::CampaignEnded);
        }
        if amount <= 0 {
            return Err(Error::BadAmount);
        }
        TokenClient::new(&env, &c.asset).transfer(&from, env.current_contract_address(), &amount);
        c.budget += amount;
        save_campaign(&env, campaign_id, &c);
        Ok(())
    }

    /// Registers an intended donation. The proof must later show exactly `amount_kobo`,
    /// dated after this call, so old transfers can't be replayed into a campaign.
    pub fn pledge(
        env: Env,
        campaign_id: u32,
        donor: Address,
        amount_kobo: u64,
    ) -> Result<u64, Error> {
        donor.require_auth();
        let c = load_campaign(&env, campaign_id)?;
        if c.closed || now(&env) > c.deadline {
            return Err(Error::CampaignEnded);
        }
        if c.budget <= 0 {
            return Err(Error::NoBudgetLeft);
        }
        if !(MIN_KOBO..=MAX_KOBO).contains(&amount_kobo) {
            return Err(Error::BadAmount);
        }
        let id: u64 = env.storage().instance().get(&Key::PledgeCount).unwrap_or(0);
        env.storage().instance().set(&Key::PledgeCount, &(id + 1));
        let reference = reference(&env, id, &donor);
        save_pledge(
            &env,
            id,
            &Pledge {
                campaign_id,
                donor: donor.clone(),
                amount_kobo,
                reference: reference.clone(),
                created_at: now(&env),
                settled: false,
                matched: 0,
            },
        );
        Pledged {
            campaign_id,
            pledge_id: id,
            donor,
            amount_kobo,
            reference,
        }
        .publish(&env);
        Ok(id)
    }

    /// Matches a pledge once a credit proof shows the beneficiary received exactly the
    /// pledged naira. Anyone may call it; the USDC only ever goes to the beneficiary.
    /// Proof failures abort with `nfa_interface::PaymentError` (codes 101–110).
    pub fn settle(
        env: Env,
        pledge_id: u64,
        circuit_id: Symbol,
        proof: Bytes,
        public_inputs: Vec<BytesN<32>>,
    ) -> Result<i128, Error> {
        let mut p = load_pledge(&env, pledge_id)?;
        if p.settled {
            return Err(Error::AlreadySettled);
        }
        let mut c = load_campaign(&env, p.campaign_id)?;
        if c.closed || now(&env) > c.deadline + SETTLE_GRACE {
            return Err(Error::CampaignEnded);
        }
        if c.budget <= 0 {
            return Err(Error::NoBudgetLeft);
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
            bank_id: c.recipient.bank_id.clone(),
            kind: AlertKind::Credit,
            amount_kobo: p.amount_kobo,
            not_before: p.created_at,
            recipient_email_hash: Some(c.recipient.email_hash.clone()),
            recipient_last4: c.recipient.last4,
            recipient_name_hash: None,
            reference: p.reference.clone(),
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
        // State first, then the external calls (T24).
        let usdc = match_for(p.amount_kobo, c.rate_kobo, c.match_bps).min(c.budget);
        p.settled = true;
        p.matched = usdc;
        c.budget -= usdc;
        c.matched_total += usdc;
        c.naira_total_kobo += p.amount_kobo;
        c.donations += 1;
        save_pledge(&env, pledge_id, &p);
        save_campaign(&env, p.campaign_id, &c);
        let me = env.current_contract_address();
        // Global: the same alert can't also settle an escrow deal or another campaign.
        match VerifierClient::new(&env, &verifier).try_consume_nullifier(&me, &facts.nullifier) {
            Ok(Ok(())) => {}
            Err(Ok(VerifierError::NotAConsumer)) => return Err(Error::NotAConsumer),
            _ => panic_with_error!(&env, PaymentError::AlreadyUsed),
        }
        if usdc > 0 {
            TokenClient::new(&env, &c.asset).transfer(&me, &c.beneficiary, &usdc);
        }
        Matched {
            campaign_id: p.campaign_id,
            pledge_id,
            amount_kobo: p.amount_kobo,
            usdc,
            nullifier: facts.nullifier,
        }
        .publish(&env);
        Ok(usdc)
    }

    /// After the deadline and the settle grace period, returns the unmatched budget to the sponsor.
    pub fn close(env: Env, campaign_id: u32) -> Result<i128, Error> {
        let mut c = load_campaign(&env, campaign_id)?;
        c.sponsor.require_auth();
        if c.closed {
            return Err(Error::CampaignEnded);
        }
        if now(&env) <= c.deadline + SETTLE_GRACE {
            return Err(Error::CampaignNotEnded);
        }
        let refunded = c.budget;
        c.budget = 0;
        c.closed = true;
        save_campaign(&env, campaign_id, &c);
        if refunded > 0 {
            TokenClient::new(&env, &c.asset).transfer(
                &env.current_contract_address(),
                &c.sponsor,
                &refunded,
            );
        }
        CampaignClosed {
            campaign_id,
            refunded,
        }
        .publish(&env);
        Ok(refunded)
    }

    pub fn campaign(env: Env, campaign_id: u32) -> Result<Campaign, Error> {
        load_campaign(&env, campaign_id)
    }

    pub fn pledge_info(env: Env, pledge_id: u64) -> Result<Pledge, Error> {
        load_pledge(&env, pledge_id)
    }

    pub fn campaign_count(env: Env) -> u32 {
        env.storage()
            .instance()
            .get(&Key::CampaignCount)
            .unwrap_or(0)
    }

    pub fn pledge_count(env: Env) -> u64 {
        env.storage().instance().get(&Key::PledgeCount).unwrap_or(0)
    }
}

#[cfg(test)]
mod test;
