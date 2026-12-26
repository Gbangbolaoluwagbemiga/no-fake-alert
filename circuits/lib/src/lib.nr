//! Shared building blocks for No Fake Alert bank-alert circuits.
//!
//! Every template circuit (one per bank and alert kind) follows the same recipe:
//! 1. verify the bank's DKIM RSA signature over the canonicalised signed header (`rsa`),
//! 2. check that each field it reads is one whole signed header line (`header`),
//! 3. check the DKIM-Signature tags that make the signature meaningful (`dkim`),
//! 4. extract and parse the payment facts (`address`, `amount`, `date`),
//! 5. publish only hashes and deal-public values (`hash`).
//!
//! Header-only proofs assume DKIM *relaxed* header canonicalisation: header names are
//! lowercase, folded lines are unfolded and there is no whitespace around the colon.
//! `dkim::assert_algorithm_and_canonicalization` enforces `c=relaxed` so this assumption is checked, not trusted.

pub mod bytes;
pub mod hash;
pub mod rsa;
pub mod header;
pub mod dkim;
pub mod address;
pub mod amount;
pub mod date;
pub mod body;
pub mod subject_credit;

/// A run of bytes inside the header: `index` is the first byte, `length` the count.
pub struct Sequence {
    pub index: u32,
    pub length: u32,
}

impl Sequence {
    pub fn end(self) -> u32 {
        self.index + self.length
    }
}

/// Number of 120-bit limbs in a 2048-bit RSA modulus, signature or Barrett parameter.
pub global KEY_LIMBS_2048: u32 = 18;
/// Number of 120-bit limbs for a 1024-bit key (some Nigerian banks still use 1024-bit DKIM keys).
pub global KEY_LIMBS_1024: u32 = 9;

/// Order of the public outputs shared by every template. The escrow contract decodes
/// public inputs by these positions, so never reorder them; append instead.
pub global OUT_KEY_HASH: u32 = 0;
pub global OUT_DKIM_DOMAIN_HASH: u32 = 1;
pub global OUT_FROM_DOMAIN_HASH: u32 = 2;
pub global OUT_TO_HASH: u32 = 3;
pub global OUT_NULLIFIER: u32 = 4;
pub global OUT_KIND: u32 = 5;
pub global OUT_AMOUNT_KOBO: u32 = 6;
pub global OUT_REFERENCE: u32 = 7;
pub global OUT_ACCOUNT_LAST4: u32 = 8;
pub global OUT_TIMESTAMP: u32 = 9;
pub global OUT_RECIPIENT_LAST4: u32 = 10;
pub global OUT_RECIPIENT_NAME_HASH: u32 = 11;
pub global OUT_SESSION_ID_HASH: u32 = 12;
pub global OUT_SENDER_NAME_HASH: u32 = 13;
pub global NUM_OUTPUTS: u32 = 14;

pub global KIND_CREDIT: Field = 0;
pub global KIND_DEBIT: Field = 1;
