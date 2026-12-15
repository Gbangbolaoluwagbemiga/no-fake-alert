//! DKIM signature check: RSA PKCS#1 v1.5 over SHA-256 of the canonicalised header.
//!
//! The public key is a private input committed to by `key_hash`, which the registry
//! pins per bank. The hash covers the Barrett parameter (`redc`) as well as the
//! modulus: a prover who could pick `redc` freely could make the big-number reduction
//! wrong and pass a bad signature (the bug zkemail.nr v2.0.0 fixed).

use bignum::{params::BigNumParams, RuntimeBigNum};
use rsa::rsa::verify_sha256_pkcs1v15;
use sha256::sha256_var;
use crate::{hash::{hash_fields, TAG_KEY, TAG_NULLIFIER}, KEY_LIMBS_1024, KEY_LIMBS_2048};

/// DKIM keys use the standard public exponent; pinning it keeps the key hash meaningful.
global RSA_EXPONENT: u32 = 65537;

pub struct DkimCheck {
    pub key_hash: Field,
    pub nullifier: Field,
}

fn to_u128<let K: u32>(limbs: [Field; K]) -> [u128; K] {
    let mut out: [u128; K] = [0; K];
    for i in 0..K {
        out[i] = limbs[i] as u128;
    }
    out
}

fn assert_limbs<let K: u32, let TOP: u32>(modulus: [Field; K], redc: [Field; K], signature: [Field; K]) {
    for i in 0..(K - 1) {
        modulus[i].assert_max_bit_size::<120>();
        redc[i].assert_max_bit_size::<120>();
        signature[i].assert_max_bit_size::<120>();
    }
    modulus[K - 1].assert_max_bit_size::<TOP>();
    redc[K - 1].assert_max_bit_size::<120>();
    signature[K - 1].assert_max_bit_size::<TOP>();
}

/// Verifies a 2048-bit DKIM signature over `header` (the exact signed bytes).
/// Returns the key commitment and the email nullifier (hash of the signature bytes,
/// which are always signed, unlike Message-ID).
pub fn verify_dkim_2048<let N: u32>(
    header: BoundedVec<u8, N>,
    modulus: [Field; KEY_LIMBS_2048],
    redc: [Field; KEY_LIMBS_2048],
    signature: [Field; KEY_LIMBS_2048],
) -> DkimCheck {
    assert_limbs::<KEY_LIMBS_2048, 8>(modulus, redc, signature);
    let header_hash = sha256_var(header.storage(), header.len() as u64);
    let params: BigNumParams<KEY_LIMBS_2048, 2048> =
        BigNumParams::new(false, to_u128(modulus), to_u128(redc));
    let sig: RuntimeBigNum<KEY_LIMBS_2048, 2048> = RuntimeBigNum::from_array(params, to_u128(signature));
    sig.validate_in_range();
    assert(verify_sha256_pkcs1v15(header_hash, sig, RSA_EXPONENT), "DKIM signature invalid");
    let mut key = [0; 2 * KEY_LIMBS_2048 + 1];
    key[0] = 2048;
    for i in 0..KEY_LIMBS_2048 {
        key[1 + i] = modulus[i];
        key[1 + KEY_LIMBS_2048 + i] = redc[i];
    }
    DkimCheck { key_hash: hash_fields(TAG_KEY, key), nullifier: hash_fields(TAG_NULLIFIER, signature) }
}

/// Same as `verify_dkim_2048` for banks that still sign with 1024-bit keys (weaker; flagged in docs/BANKS.md).
pub fn verify_dkim_1024<let N: u32>(
    header: BoundedVec<u8, N>,
    modulus: [Field; KEY_LIMBS_1024],
    redc: [Field; KEY_LIMBS_1024],
    signature: [Field; KEY_LIMBS_1024],
) -> DkimCheck {
    assert_limbs::<KEY_LIMBS_1024, 64>(modulus, redc, signature);
    let header_hash = sha256_var(header.storage(), header.len() as u64);
    let params: BigNumParams<KEY_LIMBS_1024, 1024> =
        BigNumParams::new(false, to_u128(modulus), to_u128(redc));
    let sig: RuntimeBigNum<KEY_LIMBS_1024, 1024> = RuntimeBigNum::from_array(params, to_u128(signature));
    sig.validate_in_range();
    assert(verify_sha256_pkcs1v15(header_hash, sig, RSA_EXPONENT), "DKIM signature invalid");
    let mut key = [0; 2 * KEY_LIMBS_1024 + 1];
    key[0] = 1024;
    for i in 0..KEY_LIMBS_1024 {
        key[1 + i] = modulus[i];
        key[1 + KEY_LIMBS_1024 + i] = redc[i];
    }
    DkimCheck { key_hash: hash_fields(TAG_KEY, key), nullifier: hash_fields(TAG_NULLIFIER, signature) }
}
