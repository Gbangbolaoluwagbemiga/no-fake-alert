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


// ---------------------------------------------------------------- tests (T4, T5, T6, T27)

#[test]
fn test_dkim_without_length_tag_ok() {
    let raw = "dkim-signature:v=1; h=from:subject; bh=al=; b=".as_bytes();
    let hv: BoundedVec<u8, 64> = BoundedVec::from_array(raw);
    assert_no_length_tag::<64, 64>(hv, Sequence { index: 0, length: raw.len() });
}

#[test(should_fail_with = "DKIM l= tag is not accepted")]
fn test_t4_length_tag_rejected() {
    let raw = "dkim-signature:v=1; l=100; d=x.y; b=".as_bytes();
    let hv: BoundedVec<u8, 64> = BoundedVec::from_array(raw);
    assert_no_length_tag::<64, 64>(hv, Sequence { index: 0, length: raw.len() });
}

#[test(should_fail_with = "DKIM l= tag is not accepted")]
fn test_t4_length_tag_first_rejected() {
    let raw = "dkim-signature:l=5; v=1; b=".as_bytes();
    let hv: BoundedVec<u8, 64> = BoundedVec::from_array(raw);
    assert_no_length_tag::<64, 64>(hv, Sequence { index: 0, length: raw.len() });
}

#[test(should_fail_with = "DKIM l= tag is not accepted")]
fn test_t4_length_tag_without_space_rejected() {
    let raw = "dkim-signature:v=1;l=5;b=".as_bytes();
    let hv: BoundedVec<u8, 64> = BoundedVec::from_array(raw);
    assert_no_length_tag::<64, 64>(hv, Sequence { index: 0, length: raw.len() });
}

#[test]
fn test_signed_headers_ok() {
    let raw = "from:a\r\nto:b\r\nsubject:c\r\ndate:d\r\ndkim-signature:v=1".as_bytes();
    let hv: BoundedVec<u8, 64> = BoundedVec::from_array(raw);
    assert_signed_headers(hv, true);
}

#[test(should_fail_with = "To must be signed exactly once")]
fn test_to_missing_from_signed_headers_rejected() {
    // h= without "to": the To line isn't in the signed bytes (ToAddress templates need it)
    let raw = "from:a\r\nsubject:c\r\ndate:d\r\ndkim-signature:h=from:subject:date".as_bytes();
    let hv: BoundedVec<u8, 96> = BoundedVec::from_array(raw);
    assert_signed_headers(hv, true);
}

#[test]
fn test_to_not_required_for_body_account_templates() {
    let raw = "from:a\r\nsubject:c\r\ndate:d\r\ndkim-signature:v=1".as_bytes();
    let hv: BoundedVec<u8, 64> = BoundedVec::from_array(raw);
    assert_signed_headers(hv, false);
}

#[test(should_fail_with = "From must be signed exactly once")]
fn test_t5_duplicate_from_rejected() {
    let raw = "from:bank\r\nfrom:evil\r\nto:b\r\nsubject:c\r\ndate:d\r\ndkim-signature:v=1".as_bytes();
    let hv: BoundedVec<u8, 96> = BoundedVec::from_array(raw);
    assert_signed_headers(hv, true);
}

#[test(should_fail_with = "Subject must be signed exactly once")]
fn test_t5_duplicate_subject_rejected() {
    let raw = "from:a\r\nto:b\r\nsubject:NGN 1.00\r\nsubject:NGN 50,013.00\r\ndate:d\r\ndkim-signature:v=1".as_bytes();
    let hv: BoundedVec<u8, 96> = BoundedVec::from_array(raw);
    assert_signed_headers(hv, true);
}

#[test(should_fail_with = "Date must be signed exactly once")]
fn test_t5_duplicate_date_rejected() {
    let raw = "from:a\r\nto:b\r\nsubject:c\r\ndate:d1\r\ndate:d2\r\ndkim-signature:v=1".as_bytes();
    let hv: BoundedVec<u8, 96> = BoundedVec::from_array(raw);
    assert_signed_headers(hv, true);
}

#[test(should_fail_with = "To must be signed exactly once")]
fn test_t30_duplicate_to_rejected() {
    let raw = "from:a\r\nto:merchant\r\nto:buyer\r\nsubject:c\r\ndate:d\r\ndkim-signature:v=1".as_bytes();
    let hv: BoundedVec<u8, 96> = BoundedVec::from_array(raw);
    assert_signed_headers(hv, true);
}

#[test(should_fail_with = "DKIM-Signature must be the last signed line")]
fn test_dkim_signature_must_be_last_line() {
    let raw = "dkim-signature:v=1\r\nfrom:a".as_bytes();
    let hv: BoundedVec<u8, 32> = BoundedVec::from_array(raw);
    let pre = crate::header::line_break_prefix(hv.storage());
    let _ = assert_dkim_field(hv, pre, Sequence { index: 0, length: 18 });
}

// "dkim-signature:v=1; xd=evil.com; d=bank.com; b="
//  0              15   20 23       31  35       43  47
global SPOOF: [u8; 47] = "dkim-signature:v=1; xd=evil.com; d=bank.com; b=".as_bytes();

#[test]
fn test_d_tag_at_boundary_ok() {
    let hv: BoundedVec<u8, 64> = BoundedVec::from_array(SPOOF);
    assert_tag::<64, 2, 64>(hv, Sequence { index: 0, length: 47 }, Sequence { index: 35, length: 8 }, [100, 61]);
}

#[test(should_fail_with = "DKIM tag not at a tag boundary")]
fn test_t6_t27_d_tag_inside_another_tag_rejected() {
    // pointing d= at "xd=evil.com" must not pass as the signing domain
    let hv: BoundedVec<u8, 64> = BoundedVec::from_array(SPOOF);
    assert_tag::<64, 2, 64>(hv, Sequence { index: 0, length: 47 }, Sequence { index: 23, length: 8 }, [100, 61]);
}

#[test(should_fail_with = "tag value not terminated")]
fn test_t6_d_value_truncated_rejected() {
    // "bank.co" is a prefix of the real d= value ("bank.com")
    let hv: BoundedVec<u8, 64> = BoundedVec::from_array(SPOOF);
    assert_tag::<64, 2, 64>(hv, Sequence { index: 0, length: 47 }, Sequence { index: 35, length: 7 }, [100, 61]);
}

#[test]
fn test_algorithm_and_canonicalization_ok() {
    let raw = "dkim-signature:v=1; a=rsa-sha256; c=relaxed/relaxed; b=".as_bytes();
    let hv: BoundedVec<u8, 64> = BoundedVec::from_array(raw);
    assert_algorithm_and_canonicalization(hv, Sequence { index: 0, length: 55 }, Sequence { index: 22, length: 10 }, Sequence { index: 36, length: 15 });
}

#[test(should_fail_with = "algorithm must be rsa-sha256")]
fn test_rsa_sha1_rejected() {
    let raw = "dkim-signature:v=1; a=rsa-sha1; c=relaxed/relaxed; b=".as_bytes();
    let hv: BoundedVec<u8, 64> = BoundedVec::from_array(raw);
    assert_algorithm_and_canonicalization(hv, Sequence { index: 0, length: 53 }, Sequence { index: 22, length: 8 }, Sequence { index: 34, length: 15 });
}

#[test(should_fail_with = "unexpected bytes")]
fn test_simple_header_canonicalization_rejected() {
    let raw = "dkim-signature:v=1; a=rsa-sha256; c=simple/simple; b=".as_bytes();
    let hv: BoundedVec<u8, 64> = BoundedVec::from_array(raw);
    assert_algorithm_and_canonicalization(hv, Sequence { index: 0, length: 53 }, Sequence { index: 22, length: 10 }, Sequence { index: 36, length: 13 });
}
