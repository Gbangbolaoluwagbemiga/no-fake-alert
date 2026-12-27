//! Zenith Bank credit alert: Subject and body proof, bound to the account holder.
//!
//! Zenith signs with d=zenithbank.com and a 2048-bit key. Checked against a real alert on
//! 2026-12-27 (docs/BANKS.md, D-049): Zenith does **not** sign the To: header, and the body masks
//! the account as 123****789, so neither the address nor the last 4 digits can show who was paid.
//! The signed body does show the account holder's name and those 6 digits:
//!
//! 1. The signed Subject, checked first byte to last, fixes the kind and the amount:
//!    ZENITH BANK TRANSACTION ALERT[CREDIT:NGN<amount>]
//! 2. The body is tied to the signature by its signed hash (`nfa_lib::body`).
//! 3. The greeting's name and the masked account number are read from one fixed chain of bank
//!    text. The chain must start within HOLDER_MAX_OFFSET bytes of the body. Only bank-written
//!    text comes that early: the sender's narration is in the Description row, after the chain.
//! 4. `to_hash` is a salted hash of those 6 digits and the name (TAG_ACCOUNT_HOLDER). It takes the
//!    place of the address hash, so the contracts compare it with what the recipient committed to
//!    (T30). The tag keeps it from ever equalling an address hash.
//! 5. The sender must be ebusinessgroup@: Zenith's key may sign its staff's mail too.

use nfa_lib::{
    address::{domain, extract_address},
    body::{base64_digest, sha256_tail},
    bytes::{assert_bytes_at, is_digit, lower_window, window},
    date::parse_date,
    dkim::{
        assert_algorithm_and_canonicalization, assert_dkim_field, assert_no_length_tag,
        assert_signed_headers, assert_tag,
    },
    hash::{hash_string, TAG_ACCOUNT_HOLDER, TAG_DKIM_DOMAIN, TAG_FROM_DOMAIN},
    header::{assert_header_field, line_break_prefix},
    KEY_LIMBS_2048,
    KIND_CREDIT,
    NUM_OUTPUTS,
    rsa::verify_dkim_2048,
    Sequence,
    subject_credit::subject_amount,
};

global MAX_HEADER: u32 = 1536;
global MAX_DKIM: u32 = 640;
global MAX_ADDRESS: u32 = 64;
global MAX_SUBJECT: u32 = 96;
global MAX_TAIL: u32 = 7168;
global MAX_PADDED: u32 = 7296; // MAX_TAIL + 72, rounded up to whole 64-byte blocks
global HOLDER_MAX_OFFSET: u32 = 2048;
/// A longer name would make the mailer wrap the greeting, which this template doesn't read.
global MAX_NAME: u32 = 46;

global SUBJECT_PREFIX: [u8; 40] = "ZENITH BANK TRANSACTION ALERT[CREDIT:NGN".as_bytes();
global SUBJECT_SUFFIX: [u8; 1] = "]".as_bytes();
global SENDER: [u8; 15] = "ebusinessgroup@".as_bytes();
global GREETING: [u8; 16] = "<p>Dear <strong>".as_bytes();
/// From the end of the name to the masked account number (bank template).
global NAME_TO_ACCOUNT: [u8; 532] = "</strong>,</p>\r\n<p>Please see below details of the transaction on your account:</p>\r\n<!-- Transaction Details Table -->\r\n<table class=3D\"transaction-table\" cellpadding=3D\"0\" cellspacing=3D\"0\" widt=\r\nh=3D\"100%\" style=3D\"border:1px solid #ccc; border-radius:20px; overflow:hid=\r\nden; border-collapse:separate; table-layout:fixed;\">\r\n<tbody>\r\n<tr style=3D\"background-color:#FCFCFC;\">\r\n<td width=3D\"30%\" style=3D\"padding:8px 8px 8px 18px; font-weight:bold;\">Acc=\r\nount Number</td>\r\n<td width=3D\"70%\" style=3D\"padding:8px 8px 8px 18px;\">"
    .as_bytes();
global MASK: [u8; 4] = "****".as_bytes();
global CELL_END: [u8; 7] = "</td>\r\n".as_bytes();
/// "123****789"
global MASKED_LEN: u32 = 10;

/// The 6 visible account digits followed by the holder's name, zero past the end, and its length.
/// Fails unless greeting, name, bank text and account number are one unbroken chain at `at`.
fn account_holder<let N: u32>(tail: [u8; N], at: u32, name_len: u32) -> ([u8; 64], u32) {
    assert((name_len >= 2) & (name_len <= MAX_NAME), "bad name length");
    assert_bytes_at(tail, at, GREETING);
    let name_at = at + GREETING.len();
    let name: [u8; MAX_NAME] = window(tail, name_at, name_len);
    let account_at = name_at + name_len + NAME_TO_ACCOUNT.len();
    assert_bytes_at(tail, name_at + name_len, NAME_TO_ACCOUNT);
    assert_bytes_at(tail, account_at + 3, MASK);
    assert_bytes_at(tail, account_at + MASKED_LEN, CELL_END);

    let mut out: [u8; 64] = [0; 64];
    for j in 0..3 {
        out[j] = tail[account_at + j];
        out[j + 3] = tail[account_at + 7 + j];
        assert(is_digit(out[j]) & is_digit(out[j + 3]), "expected an account digit");
    }
    for j in 0..MAX_NAME {
        if j < name_len {
            // Printable text only, and no '<', '=' or '>': the name can't hold markup or a line break.
            let c = name[j];
            assert(
                (c >= 32) & (c < 127) & (c != 60) & (c != 61) & (c != 62),
                "unexpected character in the name",
            );
        }
        out[j + 6] = name[j];
    }
    (out, name_len + 6)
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
    subject_field: Sequence,
    date_field: Sequence,
    date_has_weekday: bool,
    date_day_len: u32,
    amount_len: u32,
    body_state: [u32; 8],
    body_len: u32,
    tail: [u8; MAX_TAIL],
    tail_len: u32,
    holder_at: u32,
    name_len: u32,
    to_salt: Field,
) -> pub [Field; NUM_OUTPUTS] {
    let h = header.storage();

    // 1. The key signed exactly these header bytes (T1-T3).
    let check = verify_dkim_2048(header, modulus, redc, signature);

    // 2. DKIM-Signature: last signed line, rsa-sha256, relaxed, no l= (T4), one signed
    //    from/subject/date line each (T5, T6). To: isn't signed by Zenith; step 7 binds the holder.
    let pre = line_break_prefix(h);
    let _ = assert_dkim_field(header, pre, dkim_field);
    assert_algorithm_and_canonicalization(header, dkim_field, a_value, c_value);
    assert_no_length_tag::<MAX_HEADER, MAX_DKIM>(header, dkim_field);
    assert_signed_headers(header, false);
    assert_tag::<MAX_HEADER, 2, MAX_ADDRESS>(header, dkim_field, d_value, "d=".as_bytes());
    let d: [u8; MAX_ADDRESS] = lower_window(window(h, d_value.index, d_value.length));
    let dkim_domain_hash = hash_string::<MAX_ADDRESS, 3>(TAG_DKIM_DOMAIN, d, d_value.length, 0);

    // 3. From: the alert mailbox, and its domain, pinned separately from d= in the registry (T6, T27).
    let from_start = assert_header_field(header, pre, from_field, "from:".as_bytes());
    let from =
        extract_address::<MAX_HEADER, MAX_ADDRESS>(header, from_field, from_start, from_address);
    assert_bytes_at(from.bytes, 0, SENDER);
    let (from_domain, from_domain_len): ([u8; MAX_ADDRESS], u32) = domain(from);
    let from_domain_hash =
        hash_string::<MAX_ADDRESS, 3>(TAG_FROM_DOMAIN, from_domain, from_domain_len, 0);

    // 4. Date header: when the bank sent it (T8 is checked on-chain against the order).
    let date_start = assert_header_field(header, pre, date_field, "date:".as_bytes());
    let date_len = date_field.end() - date_start;
    let timestamp = parse_date::<40>(
        window(h, date_start, date_len),
        date_len,
        date_has_weekday,
        date_day_len,
    );

    // 5. Subject: the bank's fixed text decides credit (rule 5); only the amount may vary.
    let subject_start = assert_header_field(header, pre, subject_field, "subject:".as_bytes());
    let subject_len = subject_field.end() - subject_start;
    let subject: [u8; MAX_SUBJECT] = window(h, subject_start, subject_len);
    let amount_kobo = subject_amount(
        subject,
        subject_len,
        amount_len,
        SUBJECT_PREFIX,
        SUBJECT_SUFFIX,
    );

    // 6. The signed body hash (bh=), and the tail that ends in it.
    assert_tag::<MAX_HEADER, 3, 64>(header, dkim_field, bh_value, "bh=".as_bytes());
    assert(bh_value.length == 44, "bh= must be a SHA-256 digest");
    let bh: [u8; 44] = window(h, bh_value.index, 44);
    // relaxed/relaxed: the literals below are the relaxed form of the body.
    assert(c_value.length == 15, "body canonicalization must be relaxed");
    assert_bytes_at(h, c_value.index, "relaxed/relaxed".as_bytes());
    let digest = sha256_tail::<MAX_TAIL, MAX_PADDED>(body_state, tail, tail_len, body_len);
    assert(digest == base64_digest(bh), "body does not match the signed body hash");

    // 7. Whose account it is: early in the body, inside the hashed tail, fixed text throughout.
    assert((body_len - tail_len) + holder_at < HOLDER_MAX_OFFSET, "greeting too late in the body");
    assert(
        holder_at + GREETING.len() + name_len + NAME_TO_ACCOUNT.len() + MASKED_LEN + CELL_END.len()
            <= tail_len,
        "account row outside the tail",
    );
    let (holder, holder_len) = account_holder(tail, holder_at, name_len);
    let to_hash = hash_string::<64, 3>(TAG_ACCOUNT_HOLDER, holder, holder_len, to_salt);

    [
        check.key_hash,
        dkim_domain_hash,
        from_domain_hash,
        to_hash,
        check.nullifier,
        KIND_CREDIT,
        amount_kobo as Field,
        0, // reference: Zenith's narration isn't a fixed field; orders match on the unique amount (T26)
        0, // account_last4: Zenith shows only the last 3 digits; they are inside to_hash
        timestamp as Field,
        0, // recipient_last4: debit only
        0, // recipient_name_hash: debit only
        0, // session_id_hash: debit only
        0, // sender_name_hash: not exposed by this template
    ]
}

/// Greeting, "ADA", bank text, 012****789, end of cell; starts at byte 5.
fn sample() -> [u8; 700] {
    let mut out: [u8; 700] = [0; 700];
    for i in 0..16 {
        out[5 + i] = GREETING[i];
    }
    let name = "ADA".as_bytes();
    for i in 0..3 {
        out[21 + i] = name[i];
    }
    for i in 0..532 {
        out[24 + i] = NAME_TO_ACCOUNT[i];
    }
    let end = "012****789</td>\r\n".as_bytes();
    for i in 0..17 {
        out[556 + i] = end[i];
    }
    out
}

#[test]
fn test_holder_is_digits_then_name() {
    let (holder, len) = account_holder(sample(), 5, 3);
    let expected: [u8; 64] = window("012789ADA".as_bytes(), 0, 9);
    assert(len == 9);
    assert(holder == expected);
}

#[test(should_fail_with = "unexpected bytes")]
fn test_holder_name_cannot_be_shortened() {
    let _ = account_holder(sample(), 5, 2);
}

#[test(should_fail_with = "unexpected bytes")]
fn test_holder_rejects_changed_bank_text() {
    let mut s = sample();
    s[300] = s[300] + 1;
    let _ = account_holder(s, 5, 3);
}

#[test(should_fail_with = "expected an account digit")]
fn test_holder_rejects_masked_digit() {
    let mut s = sample();
    s[558] = 42; // "01*"
    let _ = account_holder(s, 5, 3);
}

#[test(should_fail_with = "unexpected character in the name")]
fn test_holder_name_cannot_hold_markup() {
    let mut s = sample();
    s[22] = 60; // "A<A"
    let _ = account_holder(s, 5, 3);
}
