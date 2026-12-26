use nfa_interface::Party;
use soroban_sdk::{contracterror, contracttype, Address, BytesN, Symbol, Vec};

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    NotInitialized = 1,
    AssetNotAllowed = 2,
    InvalidAmount = 3,
    InvalidRate = 4,
    AdNotFound = 5,
    AdInactive = 6,
    NotAdOwner = 7,
    InsufficientLiquidity = 8,
    AmountOutOfRange = 9,
    DealNotFound = 10,
    WrongState = 11,
    NoFreeAmount = 12,
    RecipientRequired = 13,
    NotTellerSigner = 14,
    NotAuthorizedToFlag = 15,
    DefaultWindowOpen = 16,
    DefaultAlreadyAvailable = 17,
    EscalationTooEarly = 18,
    NotExpired = 19,
    InsufficientBondReserve = 20,
    NotArbitration = 21,
    ProofRejected = 22,
    WrongBank = 23,
    WrongKind = 24,
    KeyNotValid = 25,
    WrongAmount = 26,
    AlertBeforeDeal = 27,
    RecipientNotBound = 28,
    WrongRecipient = 29,
    WrongReference = 30,
    AlertAlreadyUsed = 31,
    ArbitrationNotSet = 32,
    BondAlreadyMatched = 33,
    SelfTrade = 34,
    DealTooLarge = 35,
    /// `set_config` may not change the verifier, the registry, or an arbitration contract once set.
    ConfigLocked = 36,
    /// A window, bond or fee outside the safe bounds (see `check_config`).
    BadConfig = 37,
    /// The deal is larger than the ad's staking tier allows (more bond reserve raises the cap).
    AboveTierLimit = 38,
}

/// Which way the stablecoin moves, from the taker's point of view.
#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Side {
    /// Taker buys the asset with naira: the merchant is the locker (ad liquidity).
    BuyAsset = 0,
    /// Taker sells the asset for naira: the taker is the locker and the merchant pays naira.
    SellAsset = 1,
}

/// How the locker is protected against a payer who claims to have paid (CLAUDE.md 1.1a).
#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum ProtectionMode {
    /// The locker is a merchant running Teller, which auto-flags and sends heartbeats.
    Teller = 0,
    /// The locker watches for themselves; longer default window.
    Classic = 1,
}

#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum DealState {
    /// Stablecoin locked; waiting for naira.
    Funded = 0,
    /// Payer proved a debit; default timer running.
    PaidClaimed = 1,
    /// Locker flagged "not received"; nfa-arbitration decides.
    Disputed = 2,
    /// Paid out to the payer.
    Released = 3,
    /// Returned to the locker (expired with no claim).
    Refunded = 4,
    /// Settled by a ruling.
    Resolved = 5,
}

#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum ReleaseVia {
    CreditProof = 0,
    Manual = 1,
    Default = 2,
}

/// Where naira must be sent for a deal, and what binds a proof to it (T30, T31, T34).
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct NairaRecipient {
    pub bank_id: Symbol,
    /// Poseidon2(alert email, salt). All zero = no alert email: credit proofs can't release.
    pub email_hash: BytesN<32>,
    pub last4: u32,
    /// Poseidon2(name, per-deal salt), for debit proofs that show the name.
    pub name_hash: BytesN<32>,
}

/// A merchant staking tier: an ad whose bond reserve is at least `min_reserve` may open
/// deals up to `max_deal` each. Bond reserve is what pays "not received" bonds, so a merchant
/// with more at stake earns higher limits (and the app ranks their ads higher).
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Tier {
    pub min_reserve: i128,
    pub max_deal: i128,
}

/// An ad's current tier: `tier` is its 1-based index in `Config::tiers` (0 = below every
/// tier, or no tiers configured), `max_deal` the per-deal cap that applies now, and
/// `next_min_reserve` the reserve that unlocks the next tier, if there is one.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct TierStatus {
    pub tier: u32,
    pub max_deal: i128,
    pub next_min_reserve: Option<i128>,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Config {
    pub admin: Address,
    pub registry: Address,
    pub verifier: Address,
    pub arbitration: Option<Address>,
    pub assets: Vec<Address>,
    /// Teller-mode default window W (seconds).
    pub window_teller: u64,
    /// Classic-mode default window.
    pub window_classic: u64,
    /// Teller must flag within this long after a claim, or the default may run.
    pub auto_flag_after: u64,
    /// How long a payer has to pay after taking an ad.
    pub pay_window: u64,
    /// After `pay_by`, how long a late bank alert can still settle the deal before anyone may
    /// refund it (T54).
    pub refund_grace: u64,
    /// Liveness escalation delay (24h).
    pub escalate_after: u64,
    /// Bond = max(min_bond, amount * bond_bps / 10_000).
    pub min_bond: i128,
    pub bond_bps: u32,
    /// Share of the loser's bond paid to the arbiter who rules.
    pub arbiter_fee_bps: u32,
    pub max_deal: i128,
    /// Staking tiers, ascending in both fields. Empty: no tier limits, only `max_deal`.
    pub tiers: Vec<Tier>,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Ad {
    pub merchant: Address,
    pub side: Side,
    pub asset: Address,
    pub decimals: u32,
    /// Unlocked asset available to new deals (BuyAsset ads).
    pub liquidity: i128,
    /// Asset locked in open deals from this ad.
    pub locked: i128,
    /// Kobo per one whole unit of the asset.
    pub rate_kobo: i128,
    pub min_amount: i128,
    pub max_amount: i128,
    /// The merchant's bank details (naira recipient for BuyAsset deals).
    pub recipient: NairaRecipient,
    /// Bonds for "not received" flags are taken from here in Teller mode.
    pub bond_reserve: i128,
    /// Teller's scoped key: may only heartbeat and flag. Never releases or withdraws (T32).
    pub teller_signer: Option<Address>,
    pub protection_mode: ProtectionMode,
    pub active: bool,
}

/// The timing rules a deal was opened under. Copied from the config when the deal opens, so a
/// later config change can't move the goalposts for people already in a trade (T13).
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct DealTerms {
    /// Default window for this deal's protection mode.
    pub default_window: u64,
    pub auto_flag_after: u64,
    pub escalate_after: u64,
    /// Ledger time after which an unproven deal may be refunded: `pay_by` plus the grace.
    pub refund_after: u64,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Deal {
    pub ad_id: u32,
    pub side: Side,
    pub locker: Address,
    pub payer: Address,
    pub merchant: Address,
    pub asset: Address,
    pub amount: i128,
    /// The unique naira amount the payer must send (base + contract-chosen offset).
    pub naira_kobo: u64,
    pub recipient: NairaRecipient,
    /// The address whose (recipient, amount) pair is reserved while the deal is open.
    pub recipient_owner: Address,
    /// "NFA-XXXXXX" packed as the circuit packs it.
    pub reference: BytesN<32>,
    pub protection_mode: ProtectionMode,
    pub locker_bond: i128,
    pub payer_bond: i128,
    pub payer_bond_required: bool,
    pub created_at: u64,
    pub pay_by: u64,
    pub terms: DealTerms,
    pub state: DealState,
    pub paid_claimed_at: u64,
    pub settled_at: u64,
    pub nullifiers: Vec<BytesN<32>>,
}

#[contracttype]
#[derive(Clone, Debug, Default, Eq, PartialEq)]
pub struct Reputation {
    /// Releases proven by a bank credit alert.
    pub verified_trades: u32,
    pub manual_releases: u32,
    pub volume: i128,
    pub disputes: u32,
    pub disputes_lost: u32,
    /// Sum of (release time - created_at) over verified trades, for the median/mean on the UI.
    pub release_secs_total: u64,
}

#[contracttype]
#[derive(Clone)]
pub enum Key {
    Config,
    NextAd,
    NextDeal,
    Ad(u32),
    Deal(u64),
    OpenAmount(Address, u64),
    TellerLastSeen(Address),
    Reputation(Address),
}

pub fn party_addr(deal: &Deal, p: Party) -> Address {
    match p {
        Party::Payer => deal.payer.clone(),
        Party::Locker => deal.locker.clone(),
    }
}
