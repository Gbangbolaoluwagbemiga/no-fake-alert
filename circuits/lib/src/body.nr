//! Body proofs: tie bytes of the signed email body to the DKIM `bh=` tag.
//!
//! Banks such as GTBank put the amount only in the HTML body. The circuit receives the
//! SHA-256 state after the body's first `total_len - tail_len` bytes (computed outside the
//! circuit, a whole number of 64-byte blocks) and the remaining `tail`. It pads the tail
//! itself and finishes the hash, so the prover never supplies padding or length bytes.
//! Finding a different tail and state that end in the bank's `bh=` would mean inverting
//! SHA-256's compression function.
//!
//! The prefix stays private and unread. Templates that read fields from the tail must anchor
//! them (see `gtbank_credit`): the tail's absolute position in the body is known, because
//! `total_len` is bound by the hash's length padding.

use std::hash::sha256_compression;

/// Finishes SHA-256 over `tail[..tail_len]` from `state`, for a body of `total_len` bytes.
/// `P` must be at least `T + 72` rounded up to a multiple of 64 (room for the padding).
pub fn sha256_tail<let T: u32, let P: u32>(
    state: [u32; 8],
    tail: [u8; T],
    tail_len: u32,
    total_len: u32,
) -> [u8; 32] {
    assert(P % 64 == 0, "padded size must be whole blocks");
    assert(P >= T + 72, "padded size too small");
    assert(tail_len <= T, "tail too long");
    assert(tail_len <= total_len, "tail longer than body");
    assert((total_len - tail_len) % 64 == 0, "prefix must be whole blocks");

    // Length of the padded tail: tail, 0x80, zeros, then the 8-byte bit length.
    let padded_len = ((tail_len + 72) / 64) * 64;
    let bits: u64 = (total_len as u64) * 8;
    let mut len_bytes: [u8; 8] = [0; 8];
    for j in 0..8 {
        len_bytes[j] = ((bits >> (56 - 8 * j as u64)) & 0xff) as u8;
    }

    let mut padded: [u8; P] = [0; P];
    for i in 0..P {
        let in_tail = i < tail_len;
        let t = if i < T { tail[i] } else { 0 };
        let in_len = (i + 8 >= padded_len) & (i < padded_len);
        let li = if in_len { i + 8 - padded_len } else { 0 };
        padded[i] = if in_tail {
            t
        } else if i == tail_len {
            0x80
        } else if in_len {
            len_bytes[li]
        } else {
            0
        };
    }

    let mut h = state;
    for blk in 0..(P / 64) {
        let mut words: [u32; 16] = [0; 16];
        for w in 0..16 {
            let o = blk * 64 + w * 4;
            words[w] = ((padded[o] as u32) << 24)
                | ((padded[o + 1] as u32) << 16)
                | ((padded[o + 2] as u32) << 8)
                | (padded[o + 3] as u32);
        }
        let next = sha256_compression(words, h);
        h = if blk * 64 < padded_len { next } else { h };
    }

    let mut out: [u8; 32] = [0; 32];
    for w in 0..8 {
        out[4 * w] = (h[w] >> 24) as u8;
        out[4 * w + 1] = (h[w] >> 16) as u8;
        out[4 * w + 2] = (h[w] >> 8) as u8;
        out[4 * w + 3] = h[w] as u8;
    }
    out
}

fn b64(c: u8) -> u32 {
    let v = if (c >= 65) & (c <= 90) {
        c - 65
    } else if (c >= 97) & (c <= 122) {
        c - 71
    } else if (c >= 48) & (c <= 57) {
        c + 4
    } else if c == 43 {
        62
    } else {
        assert(c == 47, "not a base64 character");
        63
    };
    v as u32
}

/// Decodes the 44-character base64 form of a SHA-256 digest (`bh=` in DKIM).
pub fn base64_digest(s: [u8; 44]) -> [u8; 32] {
    assert(s[43] == 61, "bh= must end with one '='"); // '='
    let mut out: [u8; 32] = [0; 32];
    for g in 0..10 {
        let n = (b64(s[4 * g]) << 18)
            | (b64(s[4 * g + 1]) << 12)
            | (b64(s[4 * g + 2]) << 6)
            | b64(s[4 * g + 3]);
        out[3 * g] = (n >> 16) as u8;
        out[3 * g + 1] = (n >> 8) as u8;
        out[3 * g + 2] = n as u8;
    }
    // Last group: 3 characters + '=' carry 2 bytes; the unused low 2 bits must be zero.
    let n = (b64(s[40]) << 18) | (b64(s[41]) << 12) | (b64(s[42]) << 6);
    assert(n & 0xff == 0, "non-canonical base64");
    out[30] = (n >> 16) as u8;
    out[31] = (n >> 8) as u8;
    out
}

/// How many times `lit` starts at a position before `len` and fits inside `len`.
pub fn count_literal<let N: u32, let L: u32>(h: [u8; N], len: u32, lit: [u8; L]) -> u32 {
    let mut count = 0;
    for i in 0..(N - L + 1) {
        let mut hit = (i + L) <= len;
        for j in 0..L {
            hit = hit & (h[i + j] == lit[j]);
        }
        count += hit as u32;
    }
    count
}

// ---------------------------------------------------------------- tests

#[test]
fn test_base64_digest_of_empty_body() {
    // SHA-256 of the empty string, as DKIM writes it.
    let s = "47DEQpj8HBSa+/TImW+5JCeuQeRkm5NMpJWZG3hSuFU=".as_bytes();
    let d = base64_digest(s);
    assert(d == sha256::digest([0; 0]));
}

#[test]
fn test_sha256_tail_whole_message() {
    // No prefix: the initial state is SHA-256's IV, and the tail is the whole message.
    let iv: [u32; 8] = [
        0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab,
        0x5be0cd19,
    ];
    let msg = "abc".as_bytes();
    let mut tail: [u8; 64] = [0; 64];
    for i in 0..3 {
        tail[i] = msg[i];
    }
    let d = sha256_tail::<64, 192>(iv, tail, 3, 3);
    // FIPS 180-2 "abc" vector
    assert(d[0] == 0xba);
    assert(d[1] == 0x78);
    assert(d[31] == 0xad);
}

#[test(should_fail_with = "prefix must be whole blocks")]
fn test_sha256_tail_rejects_unaligned_prefix() {
    let iv: [u32; 8] = [0; 8];
    let tail: [u8; 64] = [0; 64];
    let _ = sha256_tail::<64, 192>(iv, tail, 10, 20);
}

#[test]
fn test_count_literal() {
    let h = "xAmountyAmountz".as_bytes();
    assert(count_literal(h, 15, "Amount".as_bytes()) == 2);
    assert(count_literal(h, 10, "Amount".as_bytes()) == 1);
}

#[test(should_fail_with = "not a base64 character")]
fn test_base64_rejects_bad_char() {
    let s = "47DEQpj8HBSa+/TImW+5JCeuQeRkm5NMpJWZG3hSuF!=".as_bytes();
    let _ = base64_digest(s);
}
