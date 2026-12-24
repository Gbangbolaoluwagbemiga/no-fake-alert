//! Opay "Transfer Successful" debit alert: body proof for payer protection (claim_paid).
//!
//! Opay signs with d=opay-nigeria.com and a 2048-bit key (Gate 0: docs/BANKS.md). Its Subject
//! is always the encoded word for "Transfer Successful", which fixes the kind as debit
//! (rule 5). Opay does not sign the Date header, so the time comes from the signed body's
//! "Transaction Date" row (Lagos time, UTC+1; D-042). Everything else is read from the signed
//! HTML body (quoted-printable, relaxed canonicalisation):
//!
//! 1. Body hash: the prover hashes the body's first blocks outside the circuit; the circuit
//!    finishes SHA-256 over the tail and requires it to equal the signed `bh=`.
//! 2. The rows from Account Number to Transaction Date are one fixed chain of Opay template
//!    bytes with four typed holes: 10 account digits, the amount ("1,000.00" after the naira
//!    sign), the transaction number (digits) and the date. Nothing else varies inside it.
//! 3. That chain is the real one, not a copy planted earlier in the email (the only text a
//!    payer can influence, the recipient's name, sits before the real rows): after the real
//!    chain comes only Opay's own footer, and the chain read must end FOOTER_MIN..FOOTER_MAX
//!    bytes before the end of the body. That window (1,100 bytes) is shorter than the chain
//!    itself (over 1,500 bytes), so a copy before the real rows ends too far from the end; it
//!    is also outside the MAX_TAIL bytes the circuit can see at all.
//! 4. The recipient's name is the Name row's value: Opay's fixed row prefix, then 2..37 name
//!    characters (A-Z, space, . - '), then the closing tag; the Name row must end
//!    NAME_GAP_MIN..NAME_GAP_MAX bytes before the Account row (only the Bank row sits between).
//!
//! Outputs for T31: the recipient's account last 4 digits and a salted hash of the
//! recipient's name, both matched on-chain against the deal. The Opay transaction number is
//! output only as a hash, for the arbiter (T15): the payer reveals it off-chain.

use nfa_lib::{
    address::{domain, extract_address},
    amount::parse_naira,
    body::{base64_digest, sha256_tail},
    bytes::{assert_bytes_at, digit, is_digit, is_upper, lower_window, parse_digits, window},
    date::days_from_civil,
    dkim::{assert_algorithm_and_canonicalization, assert_dkim_field, assert_no_length_tag, assert_tag},
    hash::{hash_string, TAG_DKIM_DOMAIN, TAG_FROM_DOMAIN, TAG_NAME, TAG_SESSION_ID, TAG_TO_ADDRESS},
    header::{assert_header_field, count_lines_named, line_break_prefix},
    rsa::verify_dkim_2048,
    KEY_LIMBS_2048, KIND_DEBIT, NUM_OUTPUTS, Sequence,
};

global MAX_HEADER: u32 = 1536;
global MAX_DKIM: u32 = 512;
global MAX_ADDRESS: u32 = 64;
global MAX_TAIL: u32 = 8192;
global MAX_PADDED: u32 = 8320; // MAX_TAIL + 72, rounded up to whole 64-byte blocks
global MAX_NAME: u32 = 37; // longer names wrap inside the quoted-printable line
/// Names are hashed in a 64-byte window, like every other name commitment (TestBank, the ads).
global NAME_WINDOW: u32 = 64;
global MAX_TXNO: u32 = 32;
global MAX_DATE: u32 = 24;
global MAX_AMOUNT: u32 = 20;
global FOOTER_MIN: u32 = 4300;
global FOOTER_MAX: u32 = 5400;
global NAME_GAP_MIN: u32 = 540;
global NAME_GAP_MAX: u32 = 660;
/// Opay's lagos-time dates carry no zone; Nigeria has no daylight saving.
global LAGOS_OFFSET: u64 = 3600;

/// The Subject Opay signs: RFC 2047 base64 for "Transfer Successful".
global SUBJECT: [u8; 40] = "=?UTF-8?B?VHJhbnNmZXIgU3VjY2Vzc2Z1bA==?=".as_bytes();

global NAME_ROW: [u8; 184] = "eft_span\">Name: </span>\r\n <em style=3D\"color: rgba(0, 0, 0, 0.85)=\r\n; font-size: 14px; font-weight: 700; font-style: normal; float: left; min-w=\r\nidth: 300px;\" class=3D\"left_em\"><span>".as_bytes();
global ACCOUNT_ROW: [u8; 194] = "eft_span\">Account Number: </span>\r\n <em style=3D\"color: rgba(0, 0, 0, 0.85)=\r\n; font-size: 14px; font-weight: 700; font-style: normal; float: left; min-w=\r\nidth: 300px;\" class=3D\"left_em\"><span>".as_bytes();
global ACCOUNT_TO_AMOUNT: [u8; 473] = "</span></em>\r\n </td>\r\n </tr>\r\n=20=20=20=20=20=20=20=20=20=20=20=20=20=20=20=20=20=20=20=20=20=20=20=20=20=\r\n=20=20\r\n <tr>\r\n <td class=3D\"align_left black\">\r\n <span style=3D\"width: 150px; color: rgb=\r\na(0, 0, 0, 0.65); font-size: 14px; display: block; float: left;\" class=3D\"l=\r\neft_span\">Amount: </span>\r\n <em style=3D\"color: rgba(0, 0, 0, 0.85)=\r\n; font-size: 14px; font-weight: 700; font-style: normal; float: left; min-w=\r\nidth: 300px;\" class=3D\"left_em\"><span>=E2=82=A6".as_bytes();
global AMOUNT_TO_TXNO: [u8; 387] = "</span></em>\r\n </td>\r\n </tr>\r\n <tr>\r\n <td class=3D\"align_left black\">\r\n <span style=3D\"width: 150px; color: rgb=\r\na(0, 0, 0, 0.65); font-size: 14px; display: block; float: left;\" class=3D\"l=\r\neft_span\">Transaction No.: </span>\r\n <em style=3D\"color: rgba(0, 0, 0, 0.85)=\r\n; font-size: 14px; font-weight: 700; font-style: normal; float: left; min-w=\r\nidth: 300px;\" class=3D\"left_em\"><span>".as_bytes();
global TXNO_TO_DATE: [u8; 388] = "</span></em>\r\n </td>\r\n </tr>\r\n <tr>\r\n <td class=3D\"align_left black\">\r\n <span style=3D\"width: 150px; color: rgb=\r\na(0, 0, 0, 0.65); font-size: 14px; display: block; float: left;\" class=3D\"l=\r\neft_span\">Transaction Date: </span>\r\n <em style=3D\"color: rgba(0, 0, 0, 0.85)=\r\n; font-size: 14px; font-weight: 700; font-style: normal; float: left; min-w=\r\nidth: 300px;\" class=3D\"left_em\"><span>".as_bytes();
global DATE_END: [u8; 30] = "</span></em>\r\n </td>\r\n </tr>\r\n".as_bytes();

global MONTHS: [[u8; 3]; 12] = [
    [74, 97, 110], [70, 101, 98], [77, 97, 114], [65, 112, 114], [77, 97, 121], [74, 117, 110],
    [74, 117, 108], [65, 117, 103], [83, 101, 112], [79, 99, 116], [78, 111, 118], [68, 101, 99],
];

fn is_name_char(c: u8) -> bool {
    is_upper(c) | (c == 32) | (c == 45) | (c == 46) | (c == 39)
}

fn is_lower(c: u8) -> bool {
    (c >= 97) & (c <= 122)
}

/// "Dec 24th, 2026 10:15:00" (Lagos time) -> unix seconds. `len` is 22 or 23.
pub fn parse_opay_date(w: [u8; MAX_DATE], len: u32) -> u64 {
    assert((len == 22) | (len == 23), "unexpected date length");
    let day_len = len - 21;
    assert(w[3] == 32, "bad date spacing");
    let mut month: u64 = 0;
    for m in 0..12 {
        if (w[0] == MONTHS[m][0]) & (w[1] == MONTHS[m][1]) & (w[2] == MONTHS[m][2]) {
            month = (m + 1) as u64;
        }
    }
    assert(month != 0, "unknown month");
    let day = if day_len == 1 { digit(w[4]) } else { digit(w[4]) * 10 + digit(w[5]) };
    let p = 4 + day_len;
    assert(is_lower(w[p]) & is_lower(w[p + 1]), "day needs its suffix"); // st, nd, rd, th
    assert((w[p + 2] == 44) & (w[p + 3] == 32), "bad date separator"); // ", "
    let year = digit(w[p + 4]) * 1000 + digit(w[p + 5]) * 100 + digit(w[p + 6]) * 10 + digit(w[p + 7]);
    assert(w[p + 8] == 32, "bad date spacing");
    let hour = digit(w[p + 9]) * 10 + digit(w[p + 10]);
    assert(w[p + 11] == 58, "bad time separator");
    let minute = digit(w[p + 12]) * 10 + digit(w[p + 13]);
    assert(w[p + 14] == 58, "bad time separator");
    let second = digit(w[p + 15]) * 10 + digit(w[p + 16]);
    assert((year >= 2020) & (year < 2200), "year out of range");
    assert((day >= 1) & (day <= 31), "bad day");
    assert((hour < 24) & (minute < 60) & (second < 61), "bad time");
    days_from_civil(year, month, day) * 86400 + hour * 3600 + minute * 60 + second - LAGOS_OFFSET
}

fn main(
    header: BoundedVec<u8, MAX_HEADER>,
    modulus: [Field; KEY_LIMBS_2048],
    redc: [Field; KEY_LIMBS_2048],
    signature: [Field; KEY_LIMBS_2048],
    dkim_field: Sequence,
    d_value: Sequence,
    a_value: Sequence,
    c_value: Sequence,
    bh_value: Sequence,
    from_field: Sequence,
    from_address: Sequence,
    to_field: Sequence,
    to_address: Sequence,
    subject_field: Sequence,
    body_state: [u32; 8],
    body_len: u32,
    tail: [u8; MAX_TAIL],
    tail_len: u32,
    name_at: u32,
    name_len: u32,
    account_at: u32,
    amount_len: u32,
    txno_len: u32,
    date_len: u32,
    to_salt: Field,
    name_salt: Field,
) -> pub [Field; NUM_OUTPUTS] {
    let h = header.storage();

    // 1. Opay signed exactly these header bytes (T1-T3).
    let dkim_check = verify_dkim_2048(header, modulus, redc, signature);

    // 2. DKIM-Signature: last signed line, rsa-sha256, relaxed, no l= (T4); From, To and
    //    Subject each signed exactly once (T5). Opay doesn't sign Date (see step 9).
    let pre = line_break_prefix(h);
    let _ = assert_dkim_field(header, pre, dkim_field);
    assert_algorithm_and_canonicalization(header, dkim_field, a_value, c_value);
    assert_no_length_tag::<MAX_HEADER, MAX_DKIM>(header, dkim_field);
    assert(count_lines_named(h, "from:".as_bytes()) == 1, "From must be signed exactly once");
    assert(count_lines_named(h, "subject:".as_bytes()) == 1, "Subject must be signed exactly once");
    assert(count_lines_named(h, "to:".as_bytes()) == 1, "To must be signed exactly once");
    assert_tag::<MAX_HEADER, 2, MAX_ADDRESS>(header, dkim_field, d_value, [100, 61]); // "d="
    let d: [u8; MAX_ADDRESS] = lower_window(window(h, d_value.index, d_value.length));
    let dkim_domain_hash = hash_string::<MAX_ADDRESS, 3>(TAG_DKIM_DOMAIN, d, d_value.length, 0);

    // 3. From: domain, pinned separately from d= in the registry (T6, T27).
    let from_start = assert_header_field(header, pre, from_field, "from:".as_bytes());
    let from = extract_address::<MAX_HEADER, MAX_ADDRESS>(header, from_field, from_start, from_address);
    let (from_domain, from_domain_len): ([u8; MAX_ADDRESS], u32) = domain(from);
    let from_domain_hash = hash_string::<MAX_ADDRESS, 3>(TAG_FROM_DOMAIN, from_domain, from_domain_len, 0);

    // 4. To: the payer's own inbox (salted). Not matched on-chain for debits.
    let to_start = assert_header_field(header, pre, to_field, "to:".as_bytes());
    let to = extract_address::<MAX_HEADER, MAX_ADDRESS>(header, to_field, to_start, to_address);
    let to_hash = hash_string::<MAX_ADDRESS, 3>(TAG_TO_ADDRESS, to.bytes, to.len, to_salt);

    // 5. Subject: Opay's transfer alert, nothing else; it fixes the kind as debit (rule 5).
    let subject_start = assert_header_field(header, pre, subject_field, "subject:".as_bytes());
    assert(subject_field.end() - subject_start == SUBJECT.len(), "not an Opay transfer alert");
    assert_bytes_at(h, subject_start, SUBJECT);

    // 6. The signed body hash (bh=), and the tail that ends in it.
    assert_tag::<MAX_HEADER, 3, 64>(header, dkim_field, bh_value, [98, 104, 61]); // "bh="
    assert(bh_value.length == 44, "bh= must be a SHA-256 digest");
    let bh: [u8; 44] = window(h, bh_value.index, 44);
    let digest = sha256_tail::<MAX_TAIL, MAX_PADDED>(body_state, tail, tail_len, body_len);
    assert(digest == base64_digest(bh), "body does not match the signed body hash");

    // 7. The fixed chain: Account Number, Amount, Transaction No., Transaction Date.
    assert_bytes_at(tail, account_at, ACCOUNT_ROW);
    let acct_at = account_at + ACCOUNT_ROW.len();
    for j in 0..10 {
        assert(is_digit(tail[acct_at + j]), "account number must be 10 digits");
    }
    let recipient_last4 = parse_digits::<MAX_TAIL, 4>(tail, acct_at + 6);
    let amount_row_at = acct_at + 10;
    assert_bytes_at(tail, amount_row_at, ACCOUNT_TO_AMOUNT);
    let amount_at = amount_row_at + ACCOUNT_TO_AMOUNT.len();
    assert(amount_len <= MAX_AMOUNT, "bad amount length");
    let amount_kobo = parse_naira::<MAX_AMOUNT>(window(tail, amount_at, amount_len), amount_len);
    let txno_row_at = amount_at + amount_len;
    assert_bytes_at(tail, txno_row_at, AMOUNT_TO_TXNO);
    let txno_at = txno_row_at + AMOUNT_TO_TXNO.len();
    assert((txno_len >= 10) & (txno_len <= MAX_TXNO), "bad transaction number length");
    let txno: [u8; MAX_TXNO] = window(tail, txno_at, txno_len);
    for j in 0..MAX_TXNO {
        if j < txno_len {
            assert(is_digit(txno[j]), "transaction number must be digits");
        }
    }
    let date_row_at = txno_at + txno_len;
    assert_bytes_at(tail, date_row_at, TXNO_TO_DATE);
    let date_at = date_row_at + TXNO_TO_DATE.len();
    assert(date_len <= MAX_DATE, "bad date length");
    let timestamp = parse_opay_date(window(tail, date_at, date_len), date_len);
    let date_end = date_at + date_len;
    assert_bytes_at(tail, date_end, DATE_END);
    assert(date_end + DATE_END.len() <= tail_len, "rows outside the tail");

    // 8. Only Opay's footer follows the chain, so it is the real one (header comment, 3).
    let after_rows = tail_len - date_end;
    assert((after_rows >= FOOTER_MIN) & (after_rows <= FOOTER_MAX), "transfer rows are not where Opay puts them");

    // 9. The recipient's name: the Name row right before the Bank and Account rows.
    assert_bytes_at(tail, name_at, NAME_ROW);
    let value_at = name_at + NAME_ROW.len();
    assert((name_len >= 2) & (name_len <= MAX_NAME), "bad recipient name length");
    let name: [u8; NAME_WINDOW] = window(tail, value_at, name_len);
    for j in 0..MAX_NAME {
        if j < name_len {
            assert(is_name_char(name[j]), "invalid recipient name character");
        }
    }
    let name_end = value_at + name_len;
    // The value ends at the closing tag, or at a soft line break just before it.
    let closes = tail[name_end] == 60; // '<'
    let wraps = (tail[name_end] == 61) & (tail[name_end + 1] == 13) & (tail[name_end + 2] == 10) & (tail[name_end + 3] == 60);
    assert(closes | wraps, "recipient name not terminated");
    assert(account_at > name_end, "Name row after the Account row");
    let gap = account_at - name_end;
    assert((gap >= NAME_GAP_MIN) & (gap <= NAME_GAP_MAX), "Name row is not where Opay puts it");
    // Salted with the deal's name salt (shared with the payer), matched on-chain (T31).
    let recipient_name_hash = hash_string::<NAME_WINDOW, 3>(TAG_NAME, name, name_len, name_salt);
    let session_id_hash = hash_string::<MAX_TXNO, 2>(TAG_SESSION_ID, txno, txno_len, 0);

    [
        dkim_check.key_hash,
        dkim_domain_hash,
        from_domain_hash,
        to_hash,
        dkim_check.nullifier,
        KIND_DEBIT,
        amount_kobo as Field,
        0, // reference: Opay's alert shows no narration; deals match on the unique amount (T26)
        0, // account_last4: the payer's own account isn't shown
        timestamp as Field,
        recipient_last4 as Field,
        recipient_name_hash,
        session_id_hash, // Opay's transaction number, not a NIBSS session ID
        0, // sender_name_hash: credit only
    ]
}

#[test]
fn test_opay_date_two_digit_day() {
    let w: [u8; MAX_DATE] = window("Dec 24th, 2026 10:15:00".as_bytes(), 0, 23);
    // 2026-12-24T09:15:00Z
    assert(parse_opay_date(w, 23) == 1798103700);
}

#[test]
fn test_opay_date_one_digit_day() {
    let w: [u8; MAX_DATE] = window("Jan 1st, 2027 00:30:00".as_bytes(), 0, 22);
    // 2026-12-31T23:30:00Z
    assert(parse_opay_date(w, 22) == 1798759800);
}

#[test(should_fail_with = "day needs its suffix")]
fn test_opay_date_rejects_missing_suffix() {
    let w: [u8; MAX_DATE] = window("Dec 24, 2026 10:15:00xx".as_bytes(), 0, 23);
    let _ = parse_opay_date(w, 23);
}

#[test(should_fail_with = "unexpected date length")]
fn test_opay_date_rejects_trailing_zone() {
    let w: [u8; MAX_DATE] = window("Dec 24th, 2026 13:36 WAT".as_bytes(), 0, 24);
    let _ = parse_opay_date(w, 24);
}
