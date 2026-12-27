//! Poseidon2 commitments used in public outputs.
//!
//! Every hash starts with a domain tag so that, for example, an email-address hash can
//! never be mistaken for a domain hash. Strings are packed 31 bytes per field element
//! (big-endian), hashed, then wrapped with `[tag, length, inner, salt]`. The TypeScript
//! prover (`packages/prover/src/hash.ts`) implements the same construction; a shared test
//! vector checks they agree.

use poseidon::poseidon2::Poseidon2;

pub global TAG_KEY: Field = 1;
pub global TAG_DKIM_DOMAIN: Field = 2;
pub global TAG_FROM_DOMAIN: Field = 3;
pub global TAG_TO_ADDRESS: Field = 4;
pub global TAG_NULLIFIER: Field = 5;
pub global TAG_NAME: Field = 6;
pub global TAG_SESSION_ID: Field = 7;
pub global TAG_ACCOUNT_HOLDER: Field = 8;

/// Packs bytes 31 per field, big-endian. `F` must be at least ceil(M / 31).
pub fn pack_bytes<let M: u32, let F: u32>(bytes: [u8; M]) -> [Field; F] {
    assert(F * 31 >= M, "not enough fields to pack");
    let mut out = [0; F];
    for i in 0..F {
        let mut acc: Field = 0;
        for j in 0..31 {
            let k = i * 31 + j;
            if k < M {
                acc = acc * 256 + bytes[k] as Field;
            } else {
                acc = acc * 256;
            }
        }
        out[i] = acc;
    }
    out
}

/// Commitment to a byte string: Poseidon2([tag, len, Poseidon2(packed), salt]).
/// `bytes` must be zero past `len` (use `bytes::window`), so equal strings always hash equally.
pub fn hash_string<let M: u32, let F: u32>(tag: Field, bytes: [u8; M], len: u32, salt: Field) -> Field {
    let packed: [Field; F] = pack_bytes(bytes);
    let inner = Poseidon2::hash(packed, F);
    Poseidon2::hash([tag, len as Field, inner, salt], 4)
}

/// Hash of a field array with a domain tag: Poseidon2([tag, Poseidon2(values)]).
pub fn hash_fields<let N: u32>(tag: Field, values: [Field; N]) -> Field {
    Poseidon2::hash([tag, Poseidon2::hash(values, N)], 2)
}

#[test]
fn test_pack_bytes_big_endian() {
    let b: [u8; 3] = [1, 2, 3];
    let p: [Field; 1] = pack_bytes(b);
    // 1,2,3 followed by 28 zero bytes
    let mut expected: Field = 0x010203;
    for _ in 0..28 {
        expected = expected * 256;
    }
    assert(p[0] == expected);
}

#[test]
fn test_hash_string_depends_on_tag_and_salt() {
    let b: [u8; 4] = [97, 98, 0, 0];
    let h1 = hash_string::<4, 1>(TAG_TO_ADDRESS, b, 2, 7);
    let h2 = hash_string::<4, 1>(TAG_FROM_DOMAIN, b, 2, 7);
    let h3 = hash_string::<4, 1>(TAG_TO_ADDRESS, b, 2, 8);
    assert(h1 != h2);
    assert(h1 != h3);
}

/// Shared test vector with packages/prover (hash.test.ts). If this changes, update both.
#[test]
fn test_vector_hash_string() {
    let b: [u8; 64] = crate::bytes::window("alerts.testbank.nfa".as_bytes(), 0, 19);
    let h = hash_string::<64, 3>(TAG_DKIM_DOMAIN, b, 19, 0);
    println(h);
}
