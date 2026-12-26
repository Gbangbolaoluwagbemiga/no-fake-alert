//! # nfa-escrow
//!
//! P2P naira <-> stablecoin escrow where a bank's DKIM-signed alert email is the only proof
//! of payment that moves money automatically. The contract knows two roles: the **locker**
//! (holds the stablecoin) and the **payer** (sends naira). Both directions use one engine.
//!
//! - **Auto-release:** a valid *credit* proof (the naira recipient's alert) pays the payer
//!   immediately. Anyone can submit it; the payout destination is fixed when the deal opens (T11).
//! - **Payer protection:** a valid *debit* proof (the payer's alert) moves the deal to
//!   `PaidClaimed`; if the locker doesn't flag in time, anyone can finalise to the payer.
//! - **Not received:** the locker (or its Teller key) flags with a bond; nfa-arbitration rules.
//!
//! The exact default and escalation rules are in CLAUDE.md 1.1a and in `default_ok` below.
//! All money (principal and bonds) stays in this contract; arbitration only decides.
#![no_std]

mod types;
pub use types::*;

use nfa_interface::{
    verify_naira_payment, AlertKind, ArbitrationClient, CloseReason, Expected, Party, PaymentError,
    VerifierClient,
};
use soroban_sdk::{
    contract, contractevent, contractimpl, token::TokenClient, xdr::ToXdr, Address, Bytes, BytesN,
    Env, Symbol, Vec,
};

const DAY_LEDGERS: u32 = 17_280;
const TTL_THRESHOLD: u32 = 30 * DAY_LEDGERS;
const TTL_EXTEND: u32 = 120 * DAY_LEDGERS;
/// Unique-amount offsets are whole naira in [1, 999]; give up after this many collisions (T36).
const AMOUNT_ATTEMPTS: u32 = 16;
const DAY: u64 = 24 * 60 * 60;
/// Longest default window an admin can set.
const MAX_WINDOW: u64 = 7 * DAY;
/// Reference alphabet without look-alikes (no I, L, O, U, 0, 1), so it survives being retyped.
const REF_ALPHABET: &[u8; 30] = b"ABCDEFGHJKMNPQRSTVWXYZ23456789";

// ---------------------------------------------------------------- events

#[contractevent(topics = ["ad_created"])]
pub struct AdCreated {
    #[topic]
    pub merchant: Address,
    pub ad_id: u32,
    pub side: Side,
    pub asset: Address,
    pub rate_kobo: i128,
}

#[contractevent(topics = ["ad_updated"])]
pub struct AdUpdated {
    #[topic]
    pub ad_id: u32,
    pub liquidity: i128,
    pub bond_reserve: i128,
    pub active: bool,
}

#[contractevent(topics = ["deal_opened"])]
pub struct DealOpened {
    #[topic]
    pub deal_id: u64,
    #[topic]
    pub merchant: Address,
    pub ad_id: u32,
    pub locker: Address,
    pub payer: Address,
    pub amount: i128,
    pub naira_kobo: u64,
    pub reference: BytesN<32>,
    pub pay_by: u64,
}

#[contractevent(topics = ["paid_claimed"])]
pub struct PaidClaimed {
    #[topic]
    pub deal_id: u64,
    pub nullifier: BytesN<32>,
    /// Hash of the NIBSS session ID on the payer's debit alert. In a dispute the payer reveals
    /// the session ID off-chain and the arbiter checks it against this hash (T15).
    pub session_id_hash: BytesN<32>,
}

#[contractevent(topics = ["deal_released"])]
pub struct DealReleased {
    #[topic]
    pub deal_id: u64,
    #[topic]
    pub merchant: Address,
    pub via: ReleaseVia,
    pub amount: i128,
    pub release_secs: u64,
    /// The credit alert's nullifier (proof releases), for the proof explorer.
    pub nullifier: Option<BytesN<32>>,
    pub circuit_id: Option<Symbol>,
}

#[contractevent(topics = ["deal_refunded"])]
pub struct DealRefunded {
    #[topic]
    pub deal_id: u64,
}

#[contractevent(topics = ["dispute_opened"])]
pub struct DisputeOpened {
    #[topic]
    pub deal_id: u64,
    pub flagged_by: Option<Address>,
    pub locker_bond: i128,
    pub escalation: bool,
}

#[contractevent(topics = ["bond_matched"])]
pub struct BondMatched {
    #[topic]
    pub deal_id: u64,
    pub payer_bond: i128,
}

#[contractevent(topics = ["deal_resolved"])]
pub struct DealResolved {
    #[topic]
    pub deal_id: u64,
    pub winner: Party,
    pub arbiter_fee: i128,
}

#[contractevent(topics = ["late_credit"])]
pub struct LateCredit {
    #[topic]
    pub deal_id: u64,
}

#[contractevent(topics = ["heartbeat"])]
pub struct Heartbeat {
    #[topic]
    pub merchant: Address,
    pub at: u64,
}

// ---------------------------------------------------------------- helpers

fn config(env: &Env) -> Result<Config, Error> {
    env.storage()
        .instance()
        .extend_ttl(TTL_THRESHOLD, TTL_EXTEND);
    env.storage()
        .instance()
        .get(&Key::Config)
        .ok_or(Error::NotInitialized)
}

fn load_ad(env: &Env, id: u32) -> Result<Ad, Error> {
    let k = Key::Ad(id);
    let ad = env
        .storage()
        .persistent()
        .get(&k)
        .ok_or(Error::AdNotFound)?;
    env.storage()
        .persistent()
        .extend_ttl(&k, TTL_THRESHOLD, TTL_EXTEND);
    Ok(ad)
}

fn save_ad(env: &Env, id: u32, ad: &Ad) {
    env.storage().persistent().set(&Key::Ad(id), ad);
    AdUpdated {
        ad_id: id,
        liquidity: ad.liquidity,
        bond_reserve: ad.bond_reserve,
        active: ad.active,
    }
    .publish(env);
}

fn load_deal(env: &Env, id: u64) -> Result<Deal, Error> {
    let k = Key::Deal(id);
    let d = env
        .storage()
        .persistent()
        .get(&k)
        .ok_or(Error::DealNotFound)?;
    env.storage()
        .persistent()
        .extend_ttl(&k, TTL_THRESHOLD, TTL_EXTEND);
    Ok(d)
}

fn save_deal(env: &Env, id: u64, d: &Deal) {
    let k = Key::Deal(id);
    env.storage().persistent().set(&k, d);
    env.storage()
        .persistent()
        .extend_ttl(&k, TTL_THRESHOLD, TTL_EXTEND);
}

fn token<'a>(env: &'a Env, asset: &Address) -> TokenClient<'a> {
    TokenClient::new(env, asset)
}

fn now(env: &Env) -> u64 {
    env.ledger().timestamp()
}

fn bond_for(cfg: &Config, amount: i128) -> i128 {
    let pct = amount * cfg.bond_bps as i128 / 10_000;
    if pct > cfg.min_bond {
        pct
    } else {
        cfg.min_bond
    }
}

fn last_seen(env: &Env, merchant: &Address) -> u64 {
    env.storage()
        .temporary()
        .get(&Key::TellerLastSeen(merchant.clone()))
        .unwrap_or(0)
}

/// CLAUDE.md 1.1a, implemented exactly:
/// - Teller mode: the window W has passed AND Teller provably ran after the moment it
///   should have auto-flagged (so a silent Teller means "not received" wasn't real).
/// - Classic mode: the longer window has passed (the locker was notified and could flag).
fn default_ok(env: &Env, deal: &Deal) -> bool {
    let window_over = now(env) >= deal.paid_claimed_at + deal.terms.default_window;
    match deal.protection_mode {
        ProtectionMode::Teller => {
            window_over
                && last_seen(env, &deal.merchant)
                    >= deal.paid_claimed_at + deal.terms.auto_flag_after
        }
        ProtectionMode::Classic => window_over,
    }
}

/// Lower bounds keep every party's reaction time meaningful. Upper bounds keep a deal from
/// being stalled for longer than people can plan for, and bonds and fees from swallowing it.
/// Testnet uses short windows (D-020).
fn check_config(c: &Config) -> Result<(), Error> {
    let ok = c.window_teller >= 600
        && c.window_classic >= 600
        && c.auto_flag_after >= 60
        && c.auto_flag_after < c.window_teller
        && c.window_teller <= MAX_WINDOW
        && c.window_classic <= MAX_WINDOW
        && c.pay_window >= 300
        && c.pay_window <= DAY
        && c.refund_grace >= 600
        && c.refund_grace <= DAY
        && c.escalate_after >= c.window_teller
        && c.escalate_after <= 2 * MAX_WINDOW
        && c.min_bond >= 0
        && c.min_bond <= c.max_deal
        && c.bond_bps <= 5_000
        && c.arbiter_fee_bps <= 5_000
        && c.max_deal > 0
        && !c.assets.is_empty()
        && tiers_ok(c);
    if ok {
        Ok(())
    } else {
        Err(Error::BadConfig)
    }
}

/// Tiers must strictly increase in both reserve and cap, and never exceed `max_deal`.
fn tiers_ok(c: &Config) -> bool {
    let mut prev: Option<Tier> = None;
    for t in c.tiers.iter() {
        if t.min_reserve < 0 || t.max_deal <= 0 || t.max_deal > c.max_deal {
            return false;
        }
        if let Some(p) = &prev {
            if t.min_reserve <= p.min_reserve || t.max_deal <= p.max_deal {
                return false;
            }
        }
        prev = Some(t);
    }
    true
}

/// The tier a bond reserve reaches under `cfg`. With no tiers configured, the cap is `max_deal`.
fn tier_status(cfg: &Config, bond_reserve: i128) -> TierStatus {
    if cfg.tiers.is_empty() {
        return TierStatus {
            tier: 0,
            max_deal: cfg.max_deal,
            next_min_reserve: None,
        };
    }
    let mut status = TierStatus {
        tier: 0,
        max_deal: 0,
        next_min_reserve: None,
    };
    for (i, t) in cfg.tiers.iter().enumerate() {
        if bond_reserve >= t.min_reserve {
            status.tier = i as u32 + 1;
            status.max_deal = t.max_deal;
        } else {
            status.next_min_reserve = Some(t.min_reserve);
            break;
        }
    }
    status
}

fn reference(env: &Env) -> BytesN<32> {
    let mut r = [0u8; 32];
    r[1..5].copy_from_slice(b"NFA-");
    for i in 0..6 {
        let idx: u64 = env.prng().gen_range(0..REF_ALPHABET.len() as u64);
        r[5 + i] = REF_ALPHABET[idx as usize];
    }
    BytesN::from_array(env, &r)
}

/// Reseeds the PRNG from the deal's identity before choosing its amount and reference.
///
/// The amount is part of a storage key (`OpenAmount`), and Soroban runs a transaction with
/// the storage footprint found in simulation. The host PRNG is seeded differently in
/// simulation and execution, so an unseeded draw reads a key outside the footprint and the
/// transaction traps. A per-deal seed makes the draw identical in both. The offset only has
/// to be unique, not secret: self-transfers are stopped by recipient binding (T30), and
/// uniqueness by the `OpenAmount` index (T36).
fn seed_for_deal(env: &Env, deal_id: u64, ad_id: u32, taker: &Address) {
    let mut b = Bytes::from_slice(env, b"nfa-deal");
    b.extend_from_array(&deal_id.to_be_bytes());
    b.extend_from_array(&ad_id.to_be_bytes());
    b.append(&taker.clone().to_xdr(env));
    let seed: BytesN<32> = env.crypto().sha256(&b).into();
    env.prng().seed(seed.into());
}

/// Picks a whole-naira amount no other open deal to the same recipient uses (T26, T36). The
/// payer pays the offset, so it scales with the deal: up to 2% of the base, but never a range
/// under ₦99 (too few free amounts) or over ₦999.
fn unique_amount(env: &Env, owner: &Address, base_kobo: i128) -> Result<u64, Error> {
    let base_naira = (base_kobo / 100) as u64;
    let max_offset = (base_naira / 50).clamp(99, 999);
    for _ in 0..AMOUNT_ATTEMPTS {
        let offset: u64 = env.prng().gen_range(1..=max_offset);
        let kobo = (base_naira + offset) * 100;
        if !env
            .storage()
            .persistent()
            .has(&Key::OpenAmount(owner.clone(), kobo))
        {
            return Ok(kobo);
        }
    }
    Err(Error::NoFreeAmount)
}

fn map_payment_error(e: PaymentError) -> Error {
    match e {
        PaymentError::ProofRejected => Error::ProofRejected,
        PaymentError::WrongBank => Error::WrongBank,
        PaymentError::WrongKind => Error::WrongKind,
        PaymentError::KeyNotValid => Error::KeyNotValid,
        PaymentError::WrongAmount => Error::WrongAmount,
        PaymentError::TooEarly => Error::AlertBeforeDeal,
        PaymentError::RecipientNotBound => Error::RecipientNotBound,
        PaymentError::WrongRecipient => Error::WrongRecipient,
        PaymentError::WrongReference => Error::WrongReference,
        PaymentError::AlreadyUsed => Error::AlertAlreadyUsed,
    }
}

fn expected(deal: &Deal, kind: AlertKind) -> Expected {
    Expected {
        bank_id: deal.recipient.bank_id.clone(),
        kind,
        amount_kobo: deal.naira_kobo,
        not_before: deal.created_at,
        recipient_email_hash: Some(deal.recipient.email_hash.clone()),
        recipient_last4: deal.recipient.last4,
        recipient_name_hash: Some(deal.recipient.name_hash.clone()),
        reference: deal.reference.clone(),
    }
}

fn reputation(env: &Env, merchant: &Address) -> Reputation {
    env.storage()
        .persistent()
        .get(&Key::Reputation(merchant.clone()))
        .unwrap_or_default()
}

fn save_reputation(env: &Env, merchant: &Address, r: &Reputation) {
    let k = Key::Reputation(merchant.clone());
    env.storage().persistent().set(&k, r);
    env.storage()
        .persistent()
        .extend_ttl(&k, TTL_THRESHOLD, TTL_EXTEND);
}

/// Ends a deal: frees its unique amount and its share of the ad's locked total.
fn close(env: &Env, deal_id: u64, deal: &mut Deal, state: DealState) -> Result<(), Error> {
    deal.state = state;
    deal.settled_at = now(env);
    save_deal(env, deal_id, deal);
    env.storage().persistent().remove(&Key::OpenAmount(
        deal.recipient_owner.clone(),
        deal.naira_kobo,
    ));
    let mut ad = load_ad(env, deal.ad_id)?;
    ad.locked -= deal.amount;
    save_ad(env, deal.ad_id, &ad);
    Ok(())
}

/// Sends the escrowed amount to the payer. State is written before any transfer (T24).
fn pay_payer(
    env: &Env,
    deal_id: u64,
    deal: &mut Deal,
    via: ReleaseVia,
    nullifier: Option<BytesN<32>>,
    circuit_id: Option<Symbol>,
) -> Result<(), Error> {
    close(env, deal_id, deal, DealState::Released)?;
    let release_secs = deal.settled_at - deal.created_at;
    let mut rep = reputation(env, &deal.merchant);
    match via {
        ReleaseVia::CreditProof => {
            rep.verified_trades += 1;
            rep.release_secs_total += release_secs;
        }
        _ => rep.manual_releases += 1,
    }
    rep.volume += deal.amount;
    save_reputation(env, &deal.merchant, &rep);
    token(env, &deal.asset).transfer(&env.current_contract_address(), &deal.payer, &deal.amount);
    DealReleased {
        deal_id,
        merchant: deal.merchant.clone(),
        via,
        amount: deal.amount,
        release_secs,
        nullifier,
        circuit_id,
    }
    .publish(env);
    Ok(())
}

/// Returns the escrowed amount to the locker: back into the ad (merchant liquidity) or to the user's wallet.
fn refund_locker(env: &Env, deal: &Deal) -> Result<(), Error> {
    match deal.side {
        Side::BuyAsset => {
            let mut ad = load_ad(env, deal.ad_id)?;
            ad.liquidity += deal.amount;
            save_ad(env, deal.ad_id, &ad);
        }
        Side::SellAsset => token(env, &deal.asset).transfer(
            &env.current_contract_address(),
            &deal.locker,
            &deal.amount,
        ),
    }
    Ok(())
}

/// Bond money owed to the locker goes back where Teller-mode bonds come from (the ad's
/// reserve), or to the locker's wallet in Classic mode.
fn credit_locker_bond(env: &Env, deal: &Deal, amount: i128) -> Result<(), Error> {
    if amount == 0 {
        return Ok(());
    }
    match deal.protection_mode {
        ProtectionMode::Teller => {
            let mut ad = load_ad(env, deal.ad_id)?;
            ad.bond_reserve += amount;
            save_ad(env, deal.ad_id, &ad);
        }
        ProtectionMode::Classic => {
            token(env, &deal.asset).transfer(&env.current_contract_address(), &deal.locker, &amount)
        }
    }
    Ok(())
}

fn arbitration(cfg: &Config) -> Result<Address, Error> {
    cfg.arbitration.clone().ok_or(Error::ArbitrationNotSet)
}

#[contract]
pub struct NfaEscrow;

#[contractimpl]
impl NfaEscrow {
    pub fn __constructor(env: Env, config: Config) -> Result<(), Error> {
        check_config(&config)?;
        env.storage().instance().set(&Key::Config, &config);
        Ok(())
    }

    pub fn config(env: Env) -> Result<Config, Error> {
        config(&env)
    }

    /// Admin: replace the configuration (e.g. set the arbitration contract after deploying it).
    /// Changes apply to how deals are settled, so on mainnet the admin must be a timelocked multisig.
    /// Tunes windows, bonds, fees, limits and assets, and can hand the admin role over.
    ///
    /// It can never swap what decides who gets paid: the verifier and the registry are fixed
    /// at deployment, and the arbitration contract can be set once (it starts unset while
    /// the two contracts are deployed against each other). Otherwise an admin could point
    /// the escrow at a verifier that accepts anything and take locked funds. Parameters are
    /// bounded so a config change can't make defaults instant or bonds confiscatory.
    pub fn set_config(env: Env, new_config: Config) -> Result<(), Error> {
        let cfg = config(&env)?;
        cfg.admin.require_auth();
        if new_config.verifier != cfg.verifier || new_config.registry != cfg.registry {
            return Err(Error::ConfigLocked);
        }
        if cfg.arbitration.is_some() && new_config.arbitration != cfg.arbitration {
            return Err(Error::ConfigLocked);
        }
        check_config(&new_config)?;
        env.storage().instance().set(&Key::Config, &new_config);
        Ok(())
    }

    // ------------------------------------------------------------ ads

    #[allow(clippy::too_many_arguments)]
    pub fn create_ad(
        env: Env,
        merchant: Address,
        side: Side,
        asset: Address,
        rate_kobo: i128,
        min_amount: i128,
        max_amount: i128,
        recipient: NairaRecipient,
        teller_signer: Option<Address>,
    ) -> Result<u32, Error> {
        merchant.require_auth();
        let cfg = config(&env)?;
        if !cfg.assets.contains(&asset) {
            return Err(Error::AssetNotAllowed);
        }
        if rate_kobo <= 0 {
            return Err(Error::InvalidRate);
        }
        if min_amount <= 0 || max_amount < min_amount || max_amount > cfg.max_deal {
            return Err(Error::InvalidAmount);
        }
        let protection_mode = if teller_signer.is_some() {
            ProtectionMode::Teller
        } else {
            ProtectionMode::Classic
        };
        let ad = Ad {
            merchant: merchant.clone(),
            side,
            asset: asset.clone(),
            decimals: token(&env, &asset).decimals(),
            liquidity: 0,
            locked: 0,
            rate_kobo,
            min_amount,
            max_amount,
            recipient,
            bond_reserve: 0,
            teller_signer,
            protection_mode,
            active: true,
        };
        let id: u32 = env.storage().instance().get(&Key::NextAd).unwrap_or(0);
        env.storage().instance().set(&Key::NextAd, &(id + 1));
        save_ad(&env, id, &ad);
        env.storage()
            .persistent()
            .extend_ttl(&Key::Ad(id), TTL_THRESHOLD, TTL_EXTEND);
        AdCreated {
            merchant,
            ad_id: id,
            side,
            asset,
            rate_kobo,
        }
        .publish(&env);
        Ok(id)
    }

    pub fn deposit_liquidity(env: Env, ad_id: u32, amount: i128) -> Result<(), Error> {
        let mut ad = load_ad(&env, ad_id)?;
        ad.merchant.require_auth();
        if amount <= 0 {
            return Err(Error::InvalidAmount);
        }
        ad.liquidity += amount;
        save_ad(&env, ad_id, &ad);
        token(&env, &ad.asset).transfer(&ad.merchant, env.current_contract_address(), &amount);
        Ok(())
    }

    /// Only unlocked liquidity can leave; amounts locked in deals stay (T23).
    pub fn withdraw_liquidity(env: Env, ad_id: u32, amount: i128) -> Result<(), Error> {
        let mut ad = load_ad(&env, ad_id)?;
        ad.merchant.require_auth();
        if amount <= 0 {
            return Err(Error::InvalidAmount);
        }
        if amount > ad.liquidity {
            return Err(Error::InsufficientLiquidity);
        }
        ad.liquidity -= amount;
        save_ad(&env, ad_id, &ad);
        token(&env, &ad.asset).transfer(&env.current_contract_address(), &ad.merchant, &amount);
        Ok(())
    }

    pub fn deposit_bond_reserve(env: Env, ad_id: u32, amount: i128) -> Result<(), Error> {
        let mut ad = load_ad(&env, ad_id)?;
        ad.merchant.require_auth();
        if amount <= 0 {
            return Err(Error::InvalidAmount);
        }
        ad.bond_reserve += amount;
        save_ad(&env, ad_id, &ad);
        token(&env, &ad.asset).transfer(&ad.merchant, env.current_contract_address(), &amount);
        Ok(())
    }

    /// Bonds already posted in disputes are no longer in the reserve, so they can't be withdrawn.
    pub fn withdraw_bond_reserve(env: Env, ad_id: u32, amount: i128) -> Result<(), Error> {
        let mut ad = load_ad(&env, ad_id)?;
        ad.merchant.require_auth();
        if amount <= 0 || amount > ad.bond_reserve {
            return Err(Error::InsufficientBondReserve);
        }
        ad.bond_reserve -= amount;
        save_ad(&env, ad_id, &ad);
        token(&env, &ad.asset).transfer(&env.current_contract_address(), &ad.merchant, &amount);
        Ok(())
    }

    pub fn set_ad_active(env: Env, ad_id: u32, active: bool) -> Result<(), Error> {
        let mut ad = load_ad(&env, ad_id)?;
        ad.merchant.require_auth();
        ad.active = active;
        save_ad(&env, ad_id, &ad);
        Ok(())
    }

    /// Sets or removes Teller's scoped key. Applies to new deals; open deals keep their mode,
    /// so switching Teller off can't be used to stall (T28).
    pub fn set_teller_signer(
        env: Env,
        ad_id: u32,
        teller_signer: Option<Address>,
    ) -> Result<(), Error> {
        let mut ad = load_ad(&env, ad_id)?;
        ad.merchant.require_auth();
        ad.protection_mode = if teller_signer.is_some() {
            ProtectionMode::Teller
        } else {
            ProtectionMode::Classic
        };
        ad.teller_signer = teller_signer;
        save_ad(&env, ad_id, &ad);
        Ok(())
    }

    // ------------------------------------------------------------ deals

    /// Opens a deal. BuyAsset: locks `amount` of the merchant's liquidity. SellAsset: the
    /// taker deposits `amount` and supplies their own bank details as `recipient` (T34).
    /// The contract picks the unique naira amount and the reference.
    pub fn take_ad(
        env: Env,
        ad_id: u32,
        taker: Address,
        amount: i128,
        recipient: Option<NairaRecipient>,
    ) -> Result<u64, Error> {
        taker.require_auth();
        let cfg = config(&env)?;
        let mut ad = load_ad(&env, ad_id)?;
        if !ad.active {
            return Err(Error::AdInactive);
        }
        if taker == ad.merchant {
            return Err(Error::SelfTrade);
        }
        if amount < ad.min_amount || amount > ad.max_amount {
            return Err(Error::AmountOutOfRange);
        }
        if amount > cfg.max_deal {
            return Err(Error::DealTooLarge);
        }
        if amount > tier_status(&cfg, ad.bond_reserve).max_deal {
            return Err(Error::AboveTierLimit);
        }
        let (locker, payer, naira_recipient, owner, mode) = match ad.side {
            Side::BuyAsset => {
                if amount > ad.liquidity {
                    return Err(Error::InsufficientLiquidity);
                }
                ad.liquidity -= amount;
                (
                    ad.merchant.clone(),
                    taker.clone(),
                    ad.recipient.clone(),
                    ad.merchant.clone(),
                    ad.protection_mode,
                )
            }
            Side::SellAsset => {
                let r = recipient.ok_or(Error::RecipientRequired)?;
                (
                    taker.clone(),
                    ad.merchant.clone(),
                    r,
                    taker.clone(),
                    ProtectionMode::Classic,
                )
            }
        };
        let base_kobo = amount * ad.rate_kobo / 10i128.pow(ad.decimals);
        if base_kobo < 100 {
            return Err(Error::InvalidAmount);
        }
        let id: u64 = env.storage().instance().get(&Key::NextDeal).unwrap_or(0);
        env.storage().instance().set(&Key::NextDeal, &(id + 1));
        seed_for_deal(&env, id, ad_id, &taker);
        let naira_kobo = unique_amount(&env, &owner, base_kobo)?;
        ad.locked += amount;
        let created_at = now(&env);
        let deal = Deal {
            ad_id,
            side: ad.side,
            locker: locker.clone(),
            payer: payer.clone(),
            merchant: ad.merchant.clone(),
            asset: ad.asset.clone(),
            amount,
            naira_kobo,
            recipient: naira_recipient,
            recipient_owner: owner.clone(),
            reference: reference(&env),
            protection_mode: mode,
            locker_bond: 0,
            payer_bond: 0,
            payer_bond_required: false,
            created_at,
            pay_by: created_at + cfg.pay_window,
            terms: DealTerms {
                default_window: match mode {
                    ProtectionMode::Teller => cfg.window_teller,
                    ProtectionMode::Classic => cfg.window_classic,
                },
                auto_flag_after: cfg.auto_flag_after,
                escalate_after: cfg.escalate_after,
                refund_after: created_at + cfg.pay_window + cfg.refund_grace,
            },
            state: DealState::Funded,
            paid_claimed_at: 0,
            settled_at: 0,
            nullifiers: Vec::new(&env),
        };
        save_deal(&env, id, &deal);
        let ok = Key::OpenAmount(owner, naira_kobo);
        env.storage().persistent().set(&ok, &id);
        env.storage()
            .persistent()
            .extend_ttl(&ok, TTL_THRESHOLD, TTL_EXTEND);
        save_ad(&env, ad_id, &ad);
        if ad.side == Side::SellAsset {
            token(&env, &ad.asset).transfer(&taker, env.current_contract_address(), &amount);
        }
        DealOpened {
            deal_id: id,
            merchant: ad.merchant,
            ad_id,
            locker,
            payer,
            amount,
            naira_kobo,
            reference: deal.reference,
            pay_by: deal.pay_by,
        }
        .publish(&env);
        Ok(id)
    }

    /// Releases to the payer on a valid **credit** proof of the naira recipient's alert.
    /// Anyone may call it (Teller relays it). Also settles PaidClaimed and Disputed deals:
    /// a late credit ends a dispute with both bonds returned and no arbiter fee (T29, T37).
    pub fn release_with_proof(
        env: Env,
        deal_id: u64,
        circuit_id: Symbol,
        proof: Bytes,
        public_inputs: Vec<BytesN<32>>,
    ) -> Result<(), Error> {
        let cfg = config(&env)?;
        let mut deal = load_deal(&env, deal_id)?;
        if !matches!(
            deal.state,
            DealState::Funded | DealState::PaidClaimed | DealState::Disputed
        ) {
            return Err(Error::WrongState);
        }
        let facts = verify_naira_payment(
            &env,
            &cfg.verifier,
            &cfg.registry,
            &circuit_id,
            &proof,
            &public_inputs,
            &expected(&deal, AlertKind::Credit),
        )
        .map_err(map_payment_error)?;
        VerifierClient::new(&env, &cfg.verifier)
            .consume_nullifier(&env.current_contract_address(), &facts.nullifier);
        deal.nullifiers.push_back(facts.nullifier.clone());
        let was_disputed = deal.state == DealState::Disputed;
        let (payer_bond, locker_bond) = (deal.payer_bond, deal.locker_bond);
        deal.payer_bond = 0;
        deal.locker_bond = 0;
        pay_payer(
            &env,
            deal_id,
            &mut deal,
            ReleaseVia::CreditProof,
            Some(facts.nullifier),
            Some(circuit_id),
        )?;
        if was_disputed {
            if payer_bond > 0 {
                token(&env, &deal.asset).transfer(
                    &env.current_contract_address(),
                    &deal.payer,
                    &payer_bond,
                );
            }
            credit_locker_bond(&env, &deal, locker_bond)?;
            ArbitrationClient::new(&env, &arbitration(&cfg)?)
                .close_dispute(&deal_id, &CloseReason::LateCredit);
            LateCredit { deal_id }.publish(&env);
        }
        Ok(())
    }

    /// The payer proves a **debit** to the deal's recipient (T31). Starts the default timer.
    pub fn claim_paid(
        env: Env,
        deal_id: u64,
        circuit_id: Symbol,
        proof: Bytes,
        public_inputs: Vec<BytesN<32>>,
    ) -> Result<(), Error> {
        let cfg = config(&env)?;
        let mut deal = load_deal(&env, deal_id)?;
        if deal.state != DealState::Funded {
            return Err(Error::WrongState);
        }
        let facts = verify_naira_payment(
            &env,
            &cfg.verifier,
            &cfg.registry,
            &circuit_id,
            &proof,
            &public_inputs,
            &expected(&deal, AlertKind::Debit),
        )
        .map_err(map_payment_error)?;
        VerifierClient::new(&env, &cfg.verifier)
            .consume_nullifier(&env.current_contract_address(), &facts.nullifier);
        deal.nullifiers.push_back(facts.nullifier.clone());
        deal.state = DealState::PaidClaimed;
        deal.paid_claimed_at = now(&env);
        save_deal(&env, deal_id, &deal);
        PaidClaimed {
            deal_id,
            nullifier: facts.nullifier,
            session_id_hash: facts.session_id_hash,
        }
        .publish(&env);
        Ok(())
    }

    /// The locker releases by hand. Never callable with Teller's key (T32).
    pub fn release_manual(env: Env, deal_id: u64) -> Result<(), Error> {
        let cfg = config(&env)?;
        let mut deal = load_deal(&env, deal_id)?;
        deal.locker.require_auth();
        if !matches!(
            deal.state,
            DealState::Funded | DealState::PaidClaimed | DealState::Disputed
        ) {
            return Err(Error::WrongState);
        }
        let was_disputed = deal.state == DealState::Disputed;
        let (payer_bond, locker_bond) = (deal.payer_bond, deal.locker_bond);
        deal.payer_bond = 0;
        deal.locker_bond = 0;
        pay_payer(&env, deal_id, &mut deal, ReleaseVia::Manual, None, None)?;
        if was_disputed {
            if payer_bond > 0 {
                token(&env, &deal.asset).transfer(
                    &env.current_contract_address(),
                    &deal.payer,
                    &payer_bond,
                );
            }
            credit_locker_bond(&env, &deal, locker_bond)?;
            ArbitrationClient::new(&env, &arbitration(&cfg)?)
                .close_dispute(&deal_id, &CloseReason::Conceded);
        }
        Ok(())
    }

    /// Teller's liveness signal, authorised by the ad's scoped Teller key (T33).
    pub fn heartbeat(env: Env, ad_id: u32) -> Result<(), Error> {
        let ad = load_ad(&env, ad_id)?;
        ad.teller_signer
            .ok_or(Error::NotTellerSigner)?
            .require_auth();
        let k = Key::TellerLastSeen(ad.merchant.clone());
        let t = now(&env);
        env.storage().temporary().set(&k, &t);
        env.storage()
            .temporary()
            .extend_ttl(&k, 7 * DAY_LEDGERS, 14 * DAY_LEDGERS);
        Heartbeat {
            merchant: ad.merchant,
            at: t,
        }
        .publish(&env);
        Ok(())
    }

    /// Pays the payer after an unanswered debit claim. Succeeds only if `default_ok` (T14).
    pub fn finalize_default(env: Env, deal_id: u64) -> Result<(), Error> {
        let mut deal = load_deal(&env, deal_id)?;
        if deal.state != DealState::PaidClaimed {
            return Err(Error::WrongState);
        }
        if !default_ok(&env, &deal) {
            return Err(Error::DefaultWindowOpen);
        }
        pay_payer(&env, deal_id, &mut deal, ReleaseVia::Default, None, None)
    }

    /// After 24h, a claim that can't default (Teller wasn't provably live) goes to an
    /// arbiter with no bonds. A locker can't turn a sure loss into arbitration (T35).
    pub fn escalate_to_arbiter(env: Env, deal_id: u64) -> Result<(), Error> {
        let cfg = config(&env)?;
        let mut deal = load_deal(&env, deal_id)?;
        if deal.state != DealState::PaidClaimed {
            return Err(Error::WrongState);
        }
        if now(&env) < deal.paid_claimed_at + deal.terms.escalate_after {
            return Err(Error::EscalationTooEarly);
        }
        if default_ok(&env, &deal) {
            return Err(Error::DefaultAlreadyAvailable);
        }
        let arb = arbitration(&cfg)?;
        deal.state = DealState::Disputed;
        deal.payer_bond_required = false;
        save_deal(&env, deal_id, &deal);
        let mut rep = reputation(&env, &deal.merchant);
        rep.disputes += 1;
        save_reputation(&env, &deal.merchant, &rep);
        ArbitrationClient::new(&env, &arb).open_dispute(
            &deal_id,
            &deal.payer,
            &deal.locker,
            &false,
        );
        DisputeOpened {
            deal_id,
            flagged_by: None,
            locker_bond: 0,
            escalation: true,
        }
        .publish(&env);
        Ok(())
    }

    /// "Not received": the locker, or Teller's key in Teller mode, flags a debit claim with
    /// a bond, before the default becomes available (T15, T16, T25).
    pub fn flag_not_received(env: Env, deal_id: u64, caller: Address) -> Result<(), Error> {
        caller.require_auth();
        let cfg = config(&env)?;
        let mut deal = load_deal(&env, deal_id)?;
        if deal.state != DealState::PaidClaimed {
            return Err(Error::WrongState);
        }
        if default_ok(&env, &deal) {
            return Err(Error::DefaultAlreadyAvailable);
        }
        let mut ad = load_ad(&env, deal.ad_id)?;
        let is_teller = deal.protection_mode == ProtectionMode::Teller
            && ad.teller_signer.as_ref() == Some(&caller);
        if caller != deal.locker && !is_teller {
            return Err(Error::NotAuthorizedToFlag);
        }
        let arb = arbitration(&cfg)?;
        let bond = bond_for(&cfg, deal.amount);
        if deal.protection_mode == ProtectionMode::Teller && ad.bond_reserve < bond {
            return Err(Error::InsufficientBondReserve);
        }
        deal.state = DealState::Disputed;
        deal.locker_bond = bond;
        deal.payer_bond_required = true;
        save_deal(&env, deal_id, &deal);
        let mut rep = reputation(&env, &deal.merchant);
        rep.disputes += 1;
        save_reputation(&env, &deal.merchant, &rep);
        match deal.protection_mode {
            ProtectionMode::Teller => {
                ad.bond_reserve -= bond;
                save_ad(&env, deal.ad_id, &ad);
            }
            ProtectionMode::Classic => token(&env, &deal.asset).transfer(
                &deal.locker,
                env.current_contract_address(),
                &bond,
            ),
        }
        ArbitrationClient::new(&env, &arb).open_dispute(&deal_id, &deal.payer, &deal.locker, &true);
        DisputeOpened {
            deal_id,
            flagged_by: Some(caller),
            locker_bond: bond,
            escalation: false,
        }
        .publish(&env);
        Ok(())
    }

    /// The payer matches the locker's bond to contest a flag. Without it, the default
    /// ruling after the evidence window goes to the locker (T17).
    pub fn match_bond(env: Env, deal_id: u64) -> Result<(), Error> {
        let cfg = config(&env)?;
        let mut deal = load_deal(&env, deal_id)?;
        deal.payer.require_auth();
        if deal.state != DealState::Disputed || !deal.payer_bond_required {
            return Err(Error::WrongState);
        }
        if deal.payer_bond > 0 {
            return Err(Error::BondAlreadyMatched);
        }
        deal.payer_bond = deal.locker_bond;
        save_deal(&env, deal_id, &deal);
        token(&env, &deal.asset).transfer(
            &deal.payer,
            env.current_contract_address(),
            &deal.payer_bond,
        );
        ArbitrationClient::new(&env, &arbitration(&cfg)?).bond_matched(&deal_id);
        BondMatched {
            deal_id,
            payer_bond: deal.payer_bond,
        }
        .publish(&env);
        Ok(())
    }

    /// Returns the asset to the locker if nobody proved anything by `pay_by` plus the grace.
    /// The grace is for bank alerts that arrive late: until it ends, a credit proof still
    /// releases and a debit proof still claims, so a payer who paid on time isn't cut off (T54).
    pub fn refund_expired(env: Env, deal_id: u64) -> Result<(), Error> {
        let mut deal = load_deal(&env, deal_id)?;
        if deal.state != DealState::Funded {
            return Err(Error::WrongState);
        }
        if now(&env) <= deal.terms.refund_after {
            return Err(Error::NotExpired);
        }
        close(&env, deal_id, &mut deal, DealState::Refunded)?;
        refund_locker(&env, &deal)?;
        DealRefunded { deal_id }.publish(&env);
        Ok(())
    }

    /// Settles a dispute. Only nfa-arbitration can call it. The loser's bond goes to the
    /// winner, minus the arbiter's fee when an arbiter ruled; the winner's bond is returned.
    pub fn apply_ruling(
        env: Env,
        deal_id: u64,
        winner: Party,
        arbiter: Option<Address>,
    ) -> Result<(), Error> {
        let cfg = config(&env)?;
        arbitration(&cfg)?.require_auth();
        let mut deal = load_deal(&env, deal_id)?;
        if deal.state != DealState::Disputed {
            return Err(Error::WrongState);
        }
        let (loser_bond, winner_bond) = match winner {
            Party::Payer => (deal.locker_bond, deal.payer_bond),
            Party::Locker => (deal.payer_bond, deal.locker_bond),
        };
        let fee = if arbiter.is_some() {
            loser_bond * cfg.arbiter_fee_bps as i128 / 10_000
        } else {
            0
        };
        let to_winner = loser_bond - fee + winner_bond;
        deal.locker_bond = 0;
        deal.payer_bond = 0;
        close(&env, deal_id, &mut deal, DealState::Resolved)?;
        let mut rep = reputation(&env, &deal.merchant);
        let merchant_party = if deal.merchant == deal.locker {
            Party::Locker
        } else {
            Party::Payer
        };
        if winner != merchant_party {
            rep.disputes_lost += 1;
        }
        if winner == Party::Payer {
            rep.volume += deal.amount;
        }
        save_reputation(&env, &deal.merchant, &rep);
        let me = env.current_contract_address();
        let t = token(&env, &deal.asset);
        match winner {
            Party::Payer => {
                t.transfer(&me, &deal.payer, &(deal.amount + to_winner));
            }
            Party::Locker => {
                refund_locker(&env, &deal)?;
                credit_locker_bond(&env, &deal, to_winner)?;
            }
        }
        if let Some(a) = arbiter {
            if fee > 0 {
                t.transfer(&me, &a, &fee);
            }
        }
        DealResolved {
            deal_id,
            winner,
            arbiter_fee: fee,
        }
        .publish(&env);
        Ok(())
    }

    // ------------------------------------------------------------ views

    pub fn get_deal(env: Env, deal_id: u64) -> Result<Deal, Error> {
        load_deal(&env, deal_id)
    }

    pub fn get_ad(env: Env, ad_id: u32) -> Result<Ad, Error> {
        load_ad(&env, ad_id)
    }

    /// The ad's staking tier and the per-deal cap it allows right now.
    pub fn ad_tier(env: Env, ad_id: u32) -> Result<TierStatus, Error> {
        let cfg = config(&env)?;
        Ok(tier_status(&cfg, load_ad(&env, ad_id)?.bond_reserve))
    }

    pub fn ad_count(env: Env) -> u32 {
        env.storage().instance().get(&Key::NextAd).unwrap_or(0)
    }

    pub fn deal_count(env: Env) -> u64 {
        env.storage().instance().get(&Key::NextDeal).unwrap_or(0)
    }

    pub fn get_reputation(env: Env, merchant: Address) -> Reputation {
        reputation(&env, &merchant)
    }

    /// The open deal paying exactly `naira_kobo` to `recipient_owner`, if any. Teller uses
    /// this to match an incoming alert to a deal by its unique amount.
    pub fn open_deal_for_amount(
        env: Env,
        recipient_owner: Address,
        naira_kobo: u64,
    ) -> Option<u64> {
        env.storage()
            .persistent()
            .get(&Key::OpenAmount(recipient_owner, naira_kobo))
    }

    pub fn teller_last_seen(env: Env, merchant: Address) -> u64 {
        last_seen(&env, &merchant)
    }

    pub fn is_nullifier_used(env: Env, nullifier: BytesN<32>) -> Result<bool, Error> {
        Ok(VerifierClient::new(&env, &config(&env)?.verifier).is_nullifier_used(&nullifier))
    }

    /// True when `finalize_default` would succeed now.
    pub fn can_finalize_default(env: Env, deal_id: u64) -> Result<bool, Error> {
        let deal = load_deal(&env, deal_id)?;
        Ok(deal.state == DealState::PaidClaimed && default_ok(&env, &deal))
    }
}

#[cfg(test)]
mod test;
