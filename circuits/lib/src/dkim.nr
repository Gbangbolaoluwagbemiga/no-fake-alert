//! DKIM-Signature tag checks.
//!
//! The canonicalised DKIM-Signature header is the last line of the signed bytes (with
//! `b=` emptied). Reading tags only from that line means `d=`, `h=` and `bh=` come from
//! the signature being verified, not from another DKIM-Signature header (zkemail.nr #73).

use crate::{bytes::window, header::{assert_header_field, count_lines_named}, Sequence};

global DKIM_NAME: [u8; 15] = [100, 107, 105, 109, 45, 115, 105, 103, 110, 97, 116, 117, 114, 101, 58]; // "dkim-signature:"
global SEMI: u8 = 59;
global SPACE: u8 = 32;
global COLON: u8 = 58;

/// Checks the DKIM-Signature line is the final signed line. Returns its value start.
pub fn assert_dkim_field<let N: u32>(header: BoundedVec<u8, N>, pre: [u32; N], dkim: Sequence) -> u32 {
    assert(dkim.end() == header.len(), "DKIM-Signature must be the last signed line");
    assert_header_field(header, pre, dkim, DKIM_NAME)
}

/// Checks that `value` is the value of tag `tag` (e.g. "d=") in the DKIM-Signature line:
/// the tag starts the value or follows "; " / ";", and the value runs to the next ';' or
/// the end of the line with no ';' inside. `MAXV` bounds the value length.
pub fn assert_tag<let N: u32, let T: u32, let MAXV: u32>(
    header: BoundedVec<u8, N>,
    dkim: Sequence,
    value: Sequence,
    tag: [u8; T],
) {
    let h = header.storage();
    let value_start = dkim.index + 15;
    let tag_start = value.index - T;
    assert(tag_start >= value_start, "tag outside DKIM-Signature");
    for j in 0..T {
        assert(h[tag_start + j] == tag[j], "wrong DKIM tag");
    }
    if tag_start != value_start {
        let p = h[tag_start - 1];
        let pp = h[tag_start - 2];
        assert((p == SEMI) | ((p == SPACE) & (pp == SEMI)), "DKIM tag not at a tag boundary");
    }
    let vend = value.end();
    assert(vend <= dkim.end(), "tag value outside DKIM-Signature");
    if vend != dkim.end() {
        assert(h[vend] == SEMI, "tag value not terminated");
    }
    let v: [u8; MAXV] = window(h, value.index, value.length);
    for j in 0..MAXV {
        assert(v[j] != SEMI, "';' inside tag value");
    }
}

/// Rejects a body-length tag (`l=`) anywhere in the DKIM-Signature: with `l=` an attacker
/// can append unsigned text to the body (T4). `MAXD` bounds the DKIM line length.
pub fn assert_no_length_tag<let N: u32, let MAXD: u32>(header: BoundedVec<u8, N>, dkim: Sequence) {
    let h = header.storage();
    let d: [u8; MAXD] = window(h, dkim.index, dkim.length);
    // index 15 is the first value byte, right after "dkim-signature:"
    for j in 15..(MAXD - 1) {
        let is_tag = (d[j] == 108) & (d[j + 1] == 61); // "l="
        let boundary = (d[j - 1] == SEMI) | ((d[j - 1] == SPACE) & (d[j - 2] == SEMI)) | (d[j - 1] == COLON);
        assert(!(is_tag & boundary), "DKIM l= tag is not accepted");
    }
}

/// Exactly one signed From, Subject and Date line, and exactly one To line when
/// `require_to` (ToAddress binding). See `header::count_lines_named` for why this covers
/// both duplicate headers (T5) and h= coverage (T6).
pub fn assert_signed_headers<let N: u32>(header: BoundedVec<u8, N>, require_to: bool) {
    let h = header.storage();
    assert(count_lines_named(h, "from:".as_bytes()) == 1, "From must be signed exactly once");
    assert(count_lines_named(h, "subject:".as_bytes()) == 1, "Subject must be signed exactly once");
    assert(count_lines_named(h, "date:".as_bytes()) == 1, "Date must be signed exactly once");
    if require_to {
        assert(count_lines_named(h, "to:".as_bytes()) == 1, "To must be signed exactly once");
    }
}

/// `a=rsa-sha256` and relaxed header canonicalisation (`c=relaxed` or `c=relaxed/...`).
pub fn assert_algorithm_and_canonicalization<let N: u32>(
    header: BoundedVec<u8, N>,
    dkim: Sequence,
    a_value: Sequence,
    c_value: Sequence,
) {
    let h = header.storage();
    assert_tag::<N, 2, 16>(header, dkim, a_value, [97, 61]); // "a="
    assert(a_value.length == 10, "algorithm must be rsa-sha256");
    crate::bytes::assert_bytes_at(h, a_value.index, "rsa-sha256".as_bytes());
    assert_tag::<N, 2, 24>(header, dkim, c_value, [99, 61]); // "c="
    crate::bytes::assert_bytes_at(h, c_value.index, "relaxed".as_bytes());
    if c_value.length != 7 {
        assert(h[c_value.index + 7] == 47, "header canonicalization must be relaxed"); // '/'
    }
}

