//! Zenith Bank credit alert, 2048-bit DKIM key. BETA: header-only proof, ToAddress binding.
//!
//! Signed Subject: ZENITH BANK TRANSACTION ALERT[CREDIT:NGN<amount>]
//! The layout comes from a published sample, not from a real alert we checked (docs/BANKS.md).
//! Only a debit sample is published; the credit wording here is inferred from it.
//! No Zenith Bank key is in nfa_registry, so a proof from this circuit can't pay a deal or an order.

use nfa_lib::{
    KEY_LIMBS_2048,
    NUM_OUTPUTS,
    rsa::verify_dkim_2048,
    subject_credit::{AlertFields, subject_credit_outputs},
};

global MAX_HEADER: u32 = 1536;
global SUBJECT_PREFIX: [u8; 40] = "ZENITH BANK TRANSACTION ALERT[CREDIT:NGN".as_bytes();
global SUBJECT_SUFFIX: [u8; 1] = "]".as_bytes();

fn main(
    header: BoundedVec<u8, MAX_HEADER>,
    modulus: [Field; KEY_LIMBS_2048],
    redc: [Field; KEY_LIMBS_2048],
    signature: [Field; KEY_LIMBS_2048],
    fields: AlertFields,
    to_salt: Field,
) -> pub [Field; NUM_OUTPUTS] {
    let check = verify_dkim_2048(header, modulus, redc, signature);
    subject_credit_outputs(header, check, fields, to_salt, SUBJECT_PREFIX, SUBJECT_SUFFIX)
}
