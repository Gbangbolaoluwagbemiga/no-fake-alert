//! TESTBANK credit alert: header-only proof, ToAddress binding.
//!
//! Signed Subject layout (fictional bank, Nigerian-alert style):
//!   TestBank Credit: NGN <amount> to ****<last4> from <SENDER NAME>; narr: <narration>
//!
//! Everything the escrow needs is in signed headers, so the body is never hashed in the
//! circuit. Outputs follow the layout in nfa_lib (see lib.nr, OUT_*).

use nfa_lib::{
    address::{domain, extract_address},
    amount::parse_naira,
    bytes::{assert_bytes_at, is_digit, is_upper, lower_window, parse_digits, window},
    date::parse_date,
    dkim::{assert_algorithm_and_canonicalization, assert_dkim_field, assert_no_length_tag, assert_signed_headers, assert_tag},
    hash::{hash_string, pack_bytes, TAG_DKIM_DOMAIN, TAG_FROM_DOMAIN, TAG_NAME, TAG_TO_ADDRESS},
    header::{assert_header_field, line_break_prefix},
    rsa::verify_dkim_2048,
    KEY_LIMBS_2048, KIND_CREDIT, NUM_OUTPUTS, Sequence,
};

global MAX_HEADER: u32 = 1024;
global MAX_SUBJECT: u32 = 200;
global MAX_DKIM: u32 = 512;
global MAX_ADDRESS: u32 = 64;
global MAX_NAME: u32 = 64;
global REF_LEN: u32 = 10;

fn is_name_char(c: u8) -> bool {
    is_upper(c) | (c == 32) | (c == 45) | (c == 46) | (c == 39) // A-Z space - . '
}

/// The narration counts as a deal reference only if it is exactly `NFA-` plus 6
/// uppercase letters or digits. Otherwise the reference output is 0 and the escrow
/// matches on the unique amount alone (bank narrations get truncated, T26).
fn reference_of(subj: [u8; MAX_SUBJECT], start: u32, len: u32) -> Field {
    let is_ref_len = len == REF_LEN;
    let r: [u8; REF_LEN] = window(subj, start, if is_ref_len { REF_LEN } else { 0 });
    let mut ok = is_ref_len & (r[0] == 78) & (r[1] == 70) & (r[2] == 65) & (r[3] == 45); // "NFA-"
    for j in 4..REF_LEN {
        ok = ok & (is_upper(r[j]) | is_digit(r[j]));
    }
    let packed: [Field; 1] = pack_bytes(r);
    if ok { packed[0] } else { 0 }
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
    from_field: Sequence,
    from_address: Sequence,
    to_field: Sequence,
    to_address: Sequence,
    subject_field: Sequence,
    date_field: Sequence,
    date_has_weekday: bool,
    date_day_len: u32,
    amount_len: u32,
    name_len: u32,
    to_salt: Field,
    name_salt: Field,
) -> pub [Field; NUM_OUTPUTS] {
    let h = header.storage();

    // 1. The bank signed exactly these header bytes (T1-T3).
    let dkim_check = verify_dkim_2048(header, modulus, redc, signature);

    // 2. DKIM-Signature: last signed line, rsa-sha256, relaxed headers, no l= (T4),
    //    exactly one signed from/to/subject/date line each (T5, T6, T30).
    let pre = line_break_prefix(h);
    let _ = assert_dkim_field(header, pre, dkim_field);
    assert_algorithm_and_canonicalization(header, dkim_field, a_value, c_value);
    assert_no_length_tag::<MAX_HEADER, MAX_DKIM>(header, dkim_field);
    assert_signed_headers(header, true);
    assert_tag::<MAX_HEADER, 2, MAX_ADDRESS>(header, dkim_field, d_value, [100, 61]); // "d="
    let d: [u8; MAX_ADDRESS] = lower_window(window(h, d_value.index, d_value.length));
    let dkim_domain_hash = hash_string::<MAX_ADDRESS, 3>(TAG_DKIM_DOMAIN, d, d_value.length, 0);

    // 3. From: domain, pinned separately from d= in the registry (T6, T27).
    let from_start = assert_header_field(header, pre, from_field, "from:".as_bytes());
    let from = extract_address::<MAX_HEADER, MAX_ADDRESS>(header, from_field, from_start, from_address);
    let (from_domain, from_domain_len): ([u8; MAX_ADDRESS], u32) = domain(from);
    let from_domain_hash = hash_string::<MAX_ADDRESS, 3>(TAG_FROM_DOMAIN, from_domain, from_domain_len, 0);

    // 4. To: who was credited, salted so the on-chain hash can't be reversed (T30).
    let to_start = assert_header_field(header, pre, to_field, "to:".as_bytes());
    let to = extract_address::<MAX_HEADER, MAX_ADDRESS>(header, to_field, to_start, to_address);
    let to_hash = hash_string::<MAX_ADDRESS, 3>(TAG_TO_ADDRESS, to.bytes, to.len, to_salt);

    // 5. Date: when the bank sent it (T8 is enforced by the escrow against created_at).
    let date_start = assert_header_field(header, pre, date_field, "date:".as_bytes());
    let date_len = date_field.end() - date_start;
    let timestamp = parse_date::<40>(window(h, date_start, date_len), date_len, date_has_weekday, date_day_len);

    // 6. Subject: kind, amount, receiving account, sender name, narration.
    let subject_start = assert_header_field(header, pre, subject_field, "subject:".as_bytes());
    let subject_len = subject_field.end() - subject_start;
    let subj: [u8; MAX_SUBJECT] = window(h, subject_start, subject_len);
    assert_bytes_at(subj, 0, "TestBank Credit: NGN ".as_bytes()); // fixed field decides credit (rule 5)
    let amount_kobo = parse_naira::<20>(window(subj, 21, amount_len), amount_len);
    let p1 = 21 + amount_len;
    assert_bytes_at(subj, p1, " to ****".as_bytes());
    let account_last4 = parse_digits::<MAX_SUBJECT, 4>(subj, p1 + 8);
    let p2 = p1 + 12;
    assert_bytes_at(subj, p2, " from ".as_bytes());
    assert(name_len >= 2, "sender name too short");
    let name: [u8; MAX_NAME] = window(subj, p2 + 6, name_len);
    for j in 0..MAX_NAME {
        if j < name_len {
            assert(is_name_char(name[j]), "invalid sender name character");
        }
    }
    let p3 = p2 + 6 + name_len;
    assert_bytes_at(subj, p3, "; narr: ".as_bytes());
    let narr_start = p3 + 8;
    let reference = reference_of(subj, narr_start, subject_len - narr_start);
    let sender_name_hash = hash_string::<MAX_NAME, 3>(TAG_NAME, name, name_len, name_salt);

    [
        dkim_check.key_hash,
        dkim_domain_hash,
        from_domain_hash,
        to_hash,
        dkim_check.nullifier,
        KIND_CREDIT,
        amount_kobo as Field,
        reference,
        account_last4 as Field,
        timestamp as Field,
        0, // recipient_last4: debit only
        0, // recipient_name_hash: debit only
        0, // session_id_hash: debit only
        sender_name_hash,
    ]
}
