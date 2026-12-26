//! Strict naira amount parser: "50,013.00" -> 5_001_300 kobo.
//!
//! Accepts exactly: 1-3 leading digits, then zero or more ",ddd" groups, then ".dd".
//! Anything else (missing decimals, misplaced commas, spaces, a leading comma) fails,
//! because an ambiguous format is how a parser gets fooled (T9).

use crate::bytes::{digit, is_digit};

pub fn parse_naira<let M: u32>(w: [u8; M], len: u32) -> u64 {
    assert((len >= 4) & (len <= M), "bad amount length");
    let mut kobo: u64 = 0;
    for i in 0..M {
        if i < len {
            let c = w[i];
            let from_end = len - 1 - i;
            if from_end < 2 {
                kobo = kobo * 10 + digit(c);
            } else if from_end == 2 {
                assert(c == 46, "amount needs '.' before kobo"); // '.'
            } else {
                // k = 0 is the last whole-naira digit; every 4th position is a comma
                let k = from_end - 3;
                if k % 4 == 3 {
                    assert(c == 44, "misplaced thousands separator"); // ','
                    assert(i != 0, "amount starts with a comma");
                } else {
                    kobo = kobo * 10 + digit(c);
                }
            }
        }
    }
    assert(is_digit(w[0]), "amount must start with a digit");
    kobo
}

/// "50,013.00" (grouped, as `parse_naira`) or "50013.00" (no separators at all). For banks whose
/// format above ₦999 isn't confirmed. Both have one reading; a mix such as "1000,000.00" fails.
pub fn parse_naira_plain_or_grouped<let M: u32>(w: [u8; M], len: u32) -> u64 {
    assert((len >= 4) & (len <= M), "bad amount length");
    let mut grouped = false;
    for i in 0..M {
        grouped = grouped | ((i < len) & (w[i] == 44)); // ','
    }
    if grouped {
        parse_naira(w, len)
    } else {
        let mut kobo: u64 = 0;
        for i in 0..M {
            if i < len {
                if i + 3 == len {
                    assert(w[i] == 46, "amount needs '.' before kobo"); // '.'
                } else {
                    kobo = kobo * 10 + digit(w[i]);
                }
            }
        }
        kobo
    }
}

#[test]
fn test_parse_naira_ok() {
    let w: [u8; 20] = crate::bytes::window("50,013.00".as_bytes(), 0, 9);
    assert(parse_naira(w, 9) == 5001300);
    let w2: [u8; 20] = crate::bytes::window("1,250,000.50".as_bytes(), 0, 12);
    assert(parse_naira(w2, 12) == 125000050);
    let w3: [u8; 20] = crate::bytes::window("999.99".as_bytes(), 0, 6);
    assert(parse_naira(w3, 6) == 99999);
}

#[test(should_fail_with = "misplaced thousands separator")]
fn test_parse_naira_rejects_bad_grouping() {
    let w: [u8; 20] = crate::bytes::window("50013.00".as_bytes(), 0, 8);
    let _ = parse_naira(w, 8);
}

#[test(should_fail_with = "amount needs '.' before kobo")]
fn test_parse_naira_rejects_missing_decimals() {
    let w: [u8; 20] = crate::bytes::window("13000".as_bytes(), 0, 5);
    let _ = parse_naira(w, 5);
}

#[test(should_fail_with = "expected a digit")]
fn test_parse_naira_rejects_edited_digit() {
    let w: [u8; 20] = crate::bytes::window("50,0O3.00".as_bytes(), 0, 9);
    let _ = parse_naira(w, 9);
}

#[test]
fn test_parse_naira_plain_or_grouped_ok() {
    let a: [u8; 20] = crate::bytes::window("50,013.00".as_bytes(), 0, 9);
    assert(parse_naira_plain_or_grouped(a, 9) == 5001300);
    let b: [u8; 20] = crate::bytes::window("50013.00".as_bytes(), 0, 8);
    assert(parse_naira_plain_or_grouped(b, 8) == 5001300);
    let c: [u8; 20] = crate::bytes::window("53.75".as_bytes(), 0, 5);
    assert(parse_naira_plain_or_grouped(c, 5) == 5375);
}

#[test(should_fail_with = "misplaced thousands separator")]
fn test_parse_naira_plain_or_grouped_rejects_a_mix() {
    let w: [u8; 20] = crate::bytes::window("1000,000.00".as_bytes(), 0, 11);
    let _ = parse_naira_plain_or_grouped(w, 11);
}

#[test(should_fail_with = "amount needs '.' before kobo")]
fn test_parse_naira_plain_or_grouped_rejects_missing_decimals() {
    let w: [u8; 20] = crate::bytes::window("13000".as_bytes(), 0, 5);
    let _ = parse_naira_plain_or_grouped(w, 5);
}
