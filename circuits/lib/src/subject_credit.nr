//! Credit alerts whose signed Subject is only fixed bank text around the amount, e.g.
//! "AccessAlert Transaction Alert [Credit: 30,000.00 NGN]".
//!
//! Header-only proof, ToAddress binding. The Subject shows no account, reference or sender, so
//! those outputs are 0 and the escrow relies on the salted To: address and the unique amount.
//! The whole Subject is checked, first byte to last, so nothing can be added to it.

use crate::{
    address::{domain, extract_address},
    amount::parse_naira_plain_or_grouped,
    bytes::{assert_bytes_at, lower_window, window},
    date::parse_date,
    dkim::{
        assert_algorithm_and_canonicalization, assert_dkim_field, assert_no_length_tag,
        assert_signed_headers, assert_tag,
    },
    hash::{hash_string, TAG_DKIM_DOMAIN, TAG_FROM_DOMAIN, TAG_TO_ADDRESS},
    header::{assert_header_field, line_break_prefix},
    KIND_CREDIT,
    NUM_OUTPUTS,
    rsa::DkimCheck,
    Sequence,
};

global MAX_DKIM: u32 = 640;
global MAX_ADDRESS: u32 = 64;
global MAX_SUBJECT: u32 = 96;
global MAX_AMOUNT: u32 = 20;

/// Where each signed field sits in the header (found by the prover, checked here).
pub struct AlertFields {
    pub dkim_field: Sequence,
    pub d_value: Sequence,
    pub a_value: Sequence,
    pub c_value: Sequence,
    pub from_field: Sequence,
    pub from_address: Sequence,
    pub to_field: Sequence,
    pub to_address: Sequence,
    pub subject_field: Sequence,
    pub date_field: Sequence,
    pub date_has_weekday: bool,
    pub date_day_len: u32,
    pub amount_len: u32,
}

/// The amount in a Subject that must be exactly `prefix` + amount + `suffix`, in kobo.
pub fn subject_amount<let S: u32, let P: u32, let Q: u32>(
    subject: [u8; S],
    subject_len: u32,
    amount_len: u32,
    prefix: [u8; P],
    suffix: [u8; Q],
) -> u64 {
    assert_bytes_at(subject, 0, prefix);
    assert_bytes_at(subject, P + amount_len, suffix);
    assert(P + amount_len + Q == subject_len, "unexpected text in the Subject");
    parse_naira_plain_or_grouped::<MAX_AMOUNT>(window(subject, P, amount_len), amount_len)
}

/// Every check after the RSA signature, and the public outputs. `check` must come from
/// `rsa::verify_dkim_*` over this same `header`.
pub fn subject_credit_outputs<let N: u32, let P: u32, let Q: u32>(
    header: BoundedVec<u8, N>,
    check: DkimCheck,
    f: AlertFields,
    to_salt: Field,
    prefix: [u8; P],
    suffix: [u8; Q],
) -> [Field; NUM_OUTPUTS] {
    let h = header.storage();

    // DKIM-Signature: rsa-sha256, relaxed headers, no l= (T4), one signed line per field (T5, T30).
    let pre = line_break_prefix(h);
    let _ = assert_dkim_field(header, pre, f.dkim_field);
    assert_algorithm_and_canonicalization(header, f.dkim_field, f.a_value, f.c_value);
    assert_no_length_tag::<N, MAX_DKIM>(header, f.dkim_field);
    assert_signed_headers(header, true);
    assert_tag::<N, 2, MAX_ADDRESS>(header, f.dkim_field, f.d_value, "d=".as_bytes());
    let d: [u8; MAX_ADDRESS] = lower_window(window(h, f.d_value.index, f.d_value.length));
    let dkim_domain_hash = hash_string::<MAX_ADDRESS, 3>(TAG_DKIM_DOMAIN, d, f.d_value.length, 0);

    // From: domain, pinned separately from d= in the registry (T6, T27).
    let from_start = assert_header_field(header, pre, f.from_field, "from:".as_bytes());
    let from = extract_address::<N, MAX_ADDRESS>(header, f.from_field, from_start, f.from_address);
    let (from_domain, from_domain_len): ([u8; MAX_ADDRESS], u32) = domain(from);
    let from_domain_hash = hash_string::<MAX_ADDRESS, 3>(TAG_FROM_DOMAIN, from_domain, from_domain_len, 0);

    // To: who was credited, salted so the on-chain hash can't be reversed (T30).
    let to_start = assert_header_field(header, pre, f.to_field, "to:".as_bytes());
    let to = extract_address::<N, MAX_ADDRESS>(header, f.to_field, to_start, f.to_address);
    let to_hash = hash_string::<MAX_ADDRESS, 3>(TAG_TO_ADDRESS, to.bytes, to.len, to_salt);

    // Date: when the bank sent it (T8 is enforced by the escrow).
    let date_start = assert_header_field(header, pre, f.date_field, "date:".as_bytes());
    let date_len = f.date_field.end() - date_start;
    let timestamp = parse_date::<40>(window(h, date_start, date_len), date_len, f.date_has_weekday, f.date_day_len);

    // Subject: the bank's fixed text decides credit; the amount is all that may vary.
    let subject_start = assert_header_field(header, pre, f.subject_field, "subject:".as_bytes());
    let subject_len = f.subject_field.end() - subject_start;
    let subject: [u8; MAX_SUBJECT] = window(h, subject_start, subject_len);
    let amount_kobo = subject_amount(subject, subject_len, f.amount_len, prefix, suffix);

    [
        check.key_hash,
        dkim_domain_hash,
        from_domain_hash,
        to_hash,
        check.nullifier,
        KIND_CREDIT,
        amount_kobo as Field,
        0, // reference: not in the Subject
        0, // account_last4: not in the Subject
        timestamp as Field,
        0, // recipient_last4: debit only
        0, // recipient_name_hash: debit only
        0, // session_id_hash: debit only
        0, // sender_name_hash: not in the Subject
    ]
}

fn subject_of<let L: u32>(s: [u8; L]) -> [u8; 96] {
    window(s, 0, L)
}

#[test]
fn test_subject_amount_ok() {
    let a = subject_of("AccessAlert Transaction Alert [Credit: 30,000.00 NGN]".as_bytes());
    assert(subject_amount(a, 53, 9, "AccessAlert Transaction Alert [Credit: ".as_bytes(), " NGN]".as_bytes()) == 3000000);
    let z = subject_of("ZENITH BANK TRANSACTION ALERT[CREDIT:NGN53.75]".as_bytes());
    assert(subject_amount(z, 46, 5, "ZENITH BANK TRANSACTION ALERT[CREDIT:NGN".as_bytes(), "]".as_bytes()) == 5375);
}

#[test(should_fail_with = "unexpected bytes")]
fn test_subject_rejects_debit() {
    let z = subject_of("ZENITH BANK TRANSACTION ALERT[DEBIT:NGN53.75]".as_bytes());
    let _ = subject_amount(z, 45, 5, "ZENITH BANK TRANSACTION ALERT[CREDIT:NGN".as_bytes(), "]".as_bytes());
}

#[test(should_fail_with = "unexpected text in the Subject")]
fn test_subject_rejects_trailing_text() {
    let z = subject_of("ZENITH BANK TRANSACTION ALERT[CREDIT:NGN53.75] REVERSED".as_bytes());
    let _ = subject_amount(z, 55, 5, "ZENITH BANK TRANSACTION ALERT[CREDIT:NGN".as_bytes(), "]".as_bytes());
}

#[test(should_fail)]
fn test_subject_rejects_shortened_amount() {
    // Claiming only part of the digits can't work: the suffix must follow the amount.
    let z = subject_of("ZENITH BANK TRANSACTION ALERT[CREDIT:NGN9953.75]".as_bytes());
    let _ = subject_amount(z, 48, 5, "ZENITH BANK TRANSACTION ALERT[CREDIT:NGN".as_bytes(), "]".as_bytes());
}
