//! RFC 5322 Date header -> unix timestamp, so the contract can require that the alert
//! was sent after the deal was created (T8).
//!
//! Accepted shape: `[Ddd, ]D[D] Mon YYYY HH:MM:SS +HHMM` with nothing after the zone.
//! The prover says whether the weekday is present and whether the day has 1 or 2
//! digits; the fixed layout around them is then checked byte by byte.

use crate::bytes::{digit, window};

global MONTHS: [[u8; 3]; 12] = [
    [74, 97, 110], [70, 101, 98], [77, 97, 114], [65, 112, 114], [77, 97, 121], [74, 117, 110],
    [74, 117, 108], [65, 117, 103], [83, 101, 112], [79, 99, 116], [78, 111, 118], [68, 101, 99],
];

/// Days since 1970-01-01 for a proleptic Gregorian date (Howard Hinnant's algorithm),
/// valid for 1970 <= year < 2200.
pub fn days_from_civil(year: u64, month: u64, day: u64) -> u64 {
    let y = if month <= 2 { year - 1 } else { year };
    let era = y / 400;
    let yoe = y - era * 400;
    let mp = if month > 2 { month - 3 } else { month + 9 };
    let doy = (153 * mp + 2) / 5 + day - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146097 + doe - 719468
}

pub fn parse_date<let M: u32>(w: [u8; M], len: u32, has_weekday: bool, day_len: u32) -> u64 {
    assert((day_len == 1) | (day_len == 2), "day must have 1 or 2 digits");
    let off: u32 = if has_weekday { 5 } else { 0 };
    if has_weekday {
        assert((w[3] == 44) & (w[4] == 32), "bad weekday separator"); // ", "
    }
    let day = if day_len == 1 { digit(w[off]) } else { digit(w[off]) * 10 + digit(w[off + 1]) };
    let p = off + day_len;
    assert(len == p + 24, "unexpected Date length");
    let fixed: [u8; 24] = window(w, p, 24);
    // " Mon YYYY HH:MM:SS +HHMM"
    assert((fixed[0] == 32) & (fixed[4] == 32) & (fixed[9] == 32) & (fixed[18] == 32), "bad Date spacing");
    assert((fixed[12] == 58) & (fixed[15] == 58), "bad time separator");
    let mut month: u64 = 0;
    for m in 0..12 {
        if (fixed[1] == MONTHS[m][0]) & (fixed[2] == MONTHS[m][1]) & (fixed[3] == MONTHS[m][2]) {
            month = (m + 1) as u64;
        }
    }
    assert(month != 0, "unknown month");
    let year = digit(fixed[5]) * 1000 + digit(fixed[6]) * 100 + digit(fixed[7]) * 10 + digit(fixed[8]);
    let hour = digit(fixed[10]) * 10 + digit(fixed[11]);
    let minute = digit(fixed[13]) * 10 + digit(fixed[14]);
    let second = digit(fixed[16]) * 10 + digit(fixed[17]);
    let sign = fixed[19];
    assert((sign == 43) | (sign == 45), "bad zone sign"); // '+' / '-'
    let zone = (digit(fixed[20]) * 10 + digit(fixed[21])) * 3600 + (digit(fixed[22]) * 10 + digit(fixed[23])) * 60;
    assert((year >= 2020) & (year < 2200), "year out of range");
    assert((day >= 1) & (day <= 31), "bad day");
    assert((hour < 24) & (minute < 60) & (second < 61), "bad time");
    assert(zone <= 14 * 3600, "bad zone");
    let local = days_from_civil(year, month, day) * 86400 + hour * 3600 + minute * 60 + second;
    if sign == 43 { local - zone } else { local + zone }
}

#[test]
fn test_parse_date_with_weekday() {
    let s = "Mon, 14 Dec 2026 18:02:11 +0100".as_bytes();
    let w: [u8; 40] = window(s, 0, 31);
    // 2026-12-14T17:02:11Z
    assert(parse_date(w, 31, true, 2) == 1797267731);
}

#[test]
fn test_parse_date_single_digit_day_no_weekday() {
    let s = "5 Jan 2027 00:00:00 -0000".as_bytes();
    let w: [u8; 40] = window(s, 0, 25);
    assert(parse_date(w, 25, false, 1) == 1799107200);
}

#[test(should_fail_with = "unexpected Date length")]
fn test_parse_date_rejects_trailing_text() {
    let s = "Mon, 14 Dec 2026 18:02:11 +0100 (WAT)".as_bytes();
    let w: [u8; 40] = window(s, 0, 37);
    let _ = parse_date(w, 37, true, 2);
}
