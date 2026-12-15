//! Signed header lines.
//!
//! In a relaxed-canonicalised header every line is `name:value` and lines are joined by
//! CRLF (folded lines are already unfolded). A field we read must be exactly one whole
//! line: it starts at the beginning of the header or right after a CRLF, it starts with
//! the expected lowercase name and colon, it contains no CR or LF, and it ends at a CRLF
//! or at the end of the header. Without these checks a prover could point a "field" at
//! bytes that span two lines or sit inside another header's value (zkemail.nr #72, #77).

use crate::{bytes::{CR, LF}, Sequence};

/// pre[i] = number of CR or LF bytes in header[0..=i]. Built once, then every
/// "no line break inside this field" check costs two lookups instead of a scan.
pub fn line_break_prefix<let N: u32>(h: [u8; N]) -> [u32; N] {
    let mut pre = [0; N];
    let mut count: u32 = 0;
    for i in 0..N {
        let c = h[i];
        count += ((c == CR) | (c == LF)) as u32;
        pre[i] = count;
    }
    pre
}

/// Number of CR/LF bytes in h[start..end), with end > start.
pub fn breaks_between<let N: u32>(pre: [u32; N], start: u32, end: u32) -> u32 {
    let before = if start == 0 { 0 } else { pre[start - 1] };
    pre[end - 1] - before
}

/// Checks that `field` is one whole signed header line named `name` (lowercase, with the
/// trailing colon, e.g. "subject:"). Returns the index of the first value byte.
pub fn assert_header_field<let N: u32, let L: u32>(
    header: BoundedVec<u8, N>,
    pre: [u32; N],
    field: Sequence,
    name: [u8; L],
) -> u32 {
    let h = header.storage();
    let len = header.len();
    let end = field.end();
    assert(field.length >= L, "field shorter than its name");
    assert(end <= len, "field past end of header");
    if field.index != 0 {
        assert(h[field.index - 1] == LF, "field not at line start");
        assert(h[field.index - 2] == CR, "field not at line start");
    }
    for j in 0..L {
        assert(h[field.index + j] == name[j], "wrong header name");
    }
    if end != len {
        assert(h[end] == CR, "field does not end at line end");
    }
    assert(breaks_between(pre, field.index, end) == 0, "line break inside field");
    field.index + L
}

/// Number of lines in the signed header that start with `name` (lowercase, with colon).
///
/// Duplicate headers (T5): we require exactly one signed From/Subject/Date (and To for
/// ToAddress templates), so the circuit can never be pointed at the "other" copy. Counting
/// lines in the signed bytes (rather than entries in `h=`) accepts banks that over-sign
/// (`h=from:from:...`), which is good practice, and it also proves coverage (T6): the
/// signed bytes are exactly the headers `h=` names. Bytes past `len` can only add matches,
/// never hide one, so prover-chosen padding can't make a check pass.
pub fn count_lines_named<let N: u32, let L: u32>(h: [u8; N], name: [u8; L]) -> u32 {
    let mut count: u32 = 0;
    for i in 0..(N - L) {
        let mut same = if i == 0 { true } else { h[i - 1] == LF };
        for j in 0..L {
            same = same & (h[i + j] == name[j]);
        }
        count += same as u32;
    }
    count
}

#[test]
fn test_count_lines_named() {
    let raw = "from:a@b.c\r\nsubject:x\r\nx-from:y\r\nsubject:z\r\ndkim-signature:h=from:subject".as_bytes();
    let hv: BoundedVec<u8, 96> = BoundedVec::from_array(raw);
    assert(count_lines_named(hv.storage(), "from:".as_bytes()) == 1);
    assert(count_lines_named(hv.storage(), "subject:".as_bytes()) == 2);
    assert(count_lines_named(hv.storage(), "date:".as_bytes()) == 0);
}

#[test]
fn test_header_field_ok() {
    let raw = "from:a@b.c\r\nsubject:hello\r\ndkim-signature:v=1".as_bytes();
    let hv: BoundedVec<u8, 64> = BoundedVec::from_array(raw);
    let pre = line_break_prefix(hv.storage());
    let v = assert_header_field(hv, pre, Sequence { index: 12, length: 13 }, "subject:".as_bytes());
    assert(v == 20);
}

#[test(should_fail_with = "line break inside field")]
fn test_header_field_spanning_two_lines_fails() {
    let raw = "subject:hello\r\nfrom:a@b.c\r\ndkim-signature:v=1".as_bytes();
    let hv: BoundedVec<u8, 64> = BoundedVec::from_array(raw);
    let pre = line_break_prefix(hv.storage());
    // claims the subject runs on through the next line
    let _ = assert_header_field(hv, pre, Sequence { index: 0, length: 25 }, "subject:".as_bytes());
}

#[test(should_fail_with = "field not at line start")]
fn test_header_field_inside_another_value_fails() {
    let raw = "x-note:subject:fake\r\nsubject:real\r\ndkim-signature:v=1".as_bytes();
    let hv: BoundedVec<u8, 64> = BoundedVec::from_array(raw);
    let pre = line_break_prefix(hv.storage());
    let _ = assert_header_field(hv, pre, Sequence { index: 7, length: 12 }, "subject:".as_bytes());
}

#[test(should_fail_with = "field does not end at line end")]
fn test_header_field_truncated_fails() {
    let raw = "subject:NGN 50,013.00\r\ndkim-signature:v=1".as_bytes();
    let hv: BoundedVec<u8, 64> = BoundedVec::from_array(raw);
    let pre = line_break_prefix(hv.storage());
    // stops before the real end of the line ("NGN 50,0")
    let _ = assert_header_field(hv, pre, Sequence { index: 0, length: 16 }, "subject:".as_bytes());
}
