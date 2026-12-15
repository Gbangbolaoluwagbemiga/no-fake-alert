//! Byte helpers. Header bytes are private inputs; every read at a prover-chosen
//! position goes through these so that bounds are always constrained.

pub global CR: u8 = 13;
pub global LF: u8 = 10;

pub fn to_lower(c: u8) -> u8 {
    if (c >= 65) & (c <= 90) { c + 32 } else { c }
}

pub fn is_digit(c: u8) -> bool {
    (c >= 48) & (c <= 57)
}

pub fn is_upper(c: u8) -> bool {
    (c >= 65) & (c <= 90)
}

/// Value of an ASCII digit; fails on anything else.
pub fn digit(c: u8) -> u64 {
    assert(is_digit(c), "expected a digit");
    (c - 48) as u64
}

/// Asserts that `lit` appears in `h` starting at `at`.
pub fn assert_bytes_at<let N: u32, let L: u32>(h: [u8; N], at: u32, lit: [u8; L]) {
    assert(at + L <= N, "literal out of range");
    for j in 0..L {
        assert(h[at + j] == lit[j], "unexpected bytes");
    }
}

/// True when `lit` appears in `h` starting at `at` (no assertion).
pub fn bytes_match_at<let N: u32, let L: u32>(h: [u8; N], at: u32, lit: [u8; L]) -> bool {
    let mut ok = at + L <= N;
    for j in 0..L {
        let idx = if at + j < N { at + j } else { 0 };
        ok = ok & (h[idx] == lit[j]);
    }
    ok
}

/// Copies `h[start..start + len]` into a fixed `M`-byte window, zero-filled past `len`.
/// Positions past `len` read index 0 instead of going out of bounds, so the zero fill is
/// enforced rather than assumed.
pub fn window<let N: u32, let M: u32>(h: [u8; N], start: u32, len: u32) -> [u8; M] {
    assert(len <= M, "window too long");
    assert(start + len <= N, "window out of range");
    let mut out = [0; M];
    for j in 0..M {
        let inside = j < len;
        let idx = if inside { start + j } else { 0 };
        let b = h[idx];
        out[j] = if inside { b } else { 0 };
    }
    out
}

/// Lowercases every byte of a window (zero padding stays zero).
pub fn lower_window<let M: u32>(w: [u8; M]) -> [u8; M] {
    let mut out = [0; M];
    for j in 0..M {
        out[j] = to_lower(w[j]);
    }
    out
}

/// Parses exactly `L` ASCII digits starting at `at` as a decimal number.
pub fn parse_digits<let N: u32, let L: u32>(h: [u8; N], at: u32) -> u64 {
    let mut v: u64 = 0;
    for j in 0..L {
        v = v * 10 + digit(h[at + j]);
    }
    v
}

#[test]
fn test_window_zero_fills() {
    let h: [u8; 8] = [1, 2, 3, 4, 5, 6, 7, 8];
    let w: [u8; 4] = window(h, 5, 2);
    assert(w == [6, 7, 0, 0]);
}

#[test(should_fail_with = "window out of range")]
fn test_window_rejects_out_of_range() {
    let h: [u8; 8] = [1, 2, 3, 4, 5, 6, 7, 8];
    let _w: [u8; 4] = window(h, 6, 3);
}

#[test]
fn test_lower_and_digits() {
    assert(to_lower(65) == 97);
    assert(to_lower(48) == 48);
    let h = "x2026y".as_bytes();
    assert(parse_digits::<6, 4>(h, 1) == 2026);
}
