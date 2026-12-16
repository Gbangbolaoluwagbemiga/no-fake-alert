//! TESTBANK debit alert: header-only proof for payer protection (claim_paid).
//!
//! Signed Subject layout (fictional bank):
//!   TestBank Debit: NGN <amount> from ****<payer last4> to ****<recipient last4> (<RECIPIENT NAME>); sess: <30 digits>; narr: <narration>
//!
//! The debit alert lands in the payer's inbox, so it proves the payer sent the money. It must
//! also show WHO was paid (T31): the recipient's last 4 digits and name are public outputs the
//! escrow matches against the deal. The NIBSS-style session ID is output only as a hash: the
//! payer reveals it to the arbiter off-chain, who checks it against this hash (T15).

use nfa_lib::{
    address::{domain, extract_address},
    amount::parse_naira,
    bytes::{assert_bytes_at, is_digit, is_upper, lower_window, parse_digits, window},
    date::parse_date,
    dkim::{assert_algorithm_and_canonicalization, assert_dkim_field, assert_no_length_tag, assert_signed_headers, assert_tag},
    hash::{hash_string, pack_bytes, TAG_DKIM_DOMAIN, TAG_FROM_DOMAIN, TAG_NAME, TAG_SESSION_ID, TAG_TO_ADDRESS},
    header::{assert_header_field, line_break_prefix},
    rsa::verify_dkim_2048,
    KEY_LIMBS_2048, KIND_DEBIT, NUM_OUTPUTS, Sequence,
};

global MAX_HEADER: u32 = 1024;
global MAX_SUBJECT: u32 = 240;
global MAX_DKIM: u32 = 512;
global MAX_ADDRESS: u32 = 64;
global MAX_NAME: u32 = 64;
global REF_LEN: u32 = 10;
global SESSION_LEN: u32 = 30;

fn is_name_char(c: u8) -> bool {
    is_upper(c) | (c == 32) | (c == 45) | (c == 46) | (c == 39)
}

fn reference_of(subj: [u8; MAX_SUBJECT], start: u32, len: u32) -> Field {
    let is_ref_len = len == REF_LEN;
    let r: [u8; REF_LEN] = window(subj, start, if is_ref_len { REF_LEN } else { 0 });
    let mut ok = is_ref_len & (r[0] == 78) & (r[1] == 70) & (r[2] == 65) & (r[3] == 45);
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

    let dkim_check = verify_dkim_2048(header, modulus, redc, signature);
    let pre = line_break_prefix(h);
    let _ = assert_dkim_field(header, pre, dkim_field);
    assert_algorithm_and_canonicalization(header, dkim_field, a_value, c_value);
    assert_no_length_tag::<MAX_HEADER, MAX_DKIM>(header, dkim_field);
    assert_signed_headers(header, true);
    assert_tag::<MAX_HEADER, 2, MAX_ADDRESS>(header, dkim_field, d_value, [100, 61]);
    let d: [u8; MAX_ADDRESS] = lower_window(window(h, d_value.index, d_value.length));
    let dkim_domain_hash = hash_string::<MAX_ADDRESS, 3>(TAG_DKIM_DOMAIN, d, d_value.length, 0);

    let from_start = assert_header_field(header, pre, from_field, "from:".as_bytes());
    let from = extract_address::<MAX_HEADER, MAX_ADDRESS>(header, from_field, from_start, from_address);
    let (from_domain, from_domain_len): ([u8; MAX_ADDRESS], u32) = domain(from);
    let from_domain_hash = hash_string::<MAX_ADDRESS, 3>(TAG_FROM_DOMAIN, from_domain, from_domain_len, 0);

    // The payer's own inbox (salted). Not matched on-chain for debits; kept for symmetry.
    let to_start = assert_header_field(header, pre, to_field, "to:".as_bytes());
    let to = extract_address::<MAX_HEADER, MAX_ADDRESS>(header, to_field, to_start, to_address);
    let to_hash = hash_string::<MAX_ADDRESS, 3>(TAG_TO_ADDRESS, to.bytes, to.len, to_salt);

    let date_start = assert_header_field(header, pre, date_field, "date:".as_bytes());
    let date_len = date_field.end() - date_start;
    let timestamp = parse_date::<40>(window(h, date_start, date_len), date_len, date_has_weekday, date_day_len);

    let subject_start = assert_header_field(header, pre, subject_field, "subject:".as_bytes());
    let subject_len = subject_field.end() - subject_start;
    let subj: [u8; MAX_SUBJECT] = window(h, subject_start, subject_len);
    assert_bytes_at(subj, 0, "TestBank Debit: NGN ".as_bytes()); // fixed field decides debit (rule 5)
    let amount_kobo = parse_naira::<20>(window(subj, 20, amount_len), amount_len);
    let p1 = 20 + amount_len;
    assert_bytes_at(subj, p1, " from ****".as_bytes());
    let account_last4 = parse_digits::<MAX_SUBJECT, 4>(subj, p1 + 10);
    let p2 = p1 + 14;
    assert_bytes_at(subj, p2, " to ****".as_bytes());
    let recipient_last4 = parse_digits::<MAX_SUBJECT, 4>(subj, p2 + 8);
    let p3 = p2 + 12;
    assert_bytes_at(subj, p3, " (".as_bytes());
    assert(name_len >= 2, "recipient name too short");
    let name: [u8; MAX_NAME] = window(subj, p3 + 2, name_len);
    for j in 0..MAX_NAME {
        if j < name_len {
            assert(is_name_char(name[j]), "invalid recipient name character");
        }
    }
    let p4 = p3 + 2 + name_len;
    assert_bytes_at(subj, p4, "); sess: ".as_bytes());
    let sess: [u8; 32] = window(subj, p4 + 9, SESSION_LEN);
    for j in 0..SESSION_LEN {
        assert(is_digit(sess[j]), "session id must be 30 digits");
    }
    let p5 = p4 + 9 + SESSION_LEN;
    assert_bytes_at(subj, p5, "; narr: ".as_bytes());
    let narr_start = p5 + 8;
    let reference = reference_of(subj, narr_start, subject_len - narr_start);

    // Salted with the deal's per-ad name salt (shared with the payer), matched on-chain (T31).
    let recipient_name_hash = hash_string::<MAX_NAME, 3>(TAG_NAME, name, name_len, name_salt);
    let session_id_hash = hash_string::<32, 2>(TAG_SESSION_ID, sess, SESSION_LEN, 0);

    [
        dkim_check.key_hash,
        dkim_domain_hash,
        from_domain_hash,
        to_hash,
        dkim_check.nullifier,
        KIND_DEBIT,
        amount_kobo as Field,
        reference,
        account_last4 as Field,
        timestamp as Field,
        recipient_last4 as Field,
        recipient_name_hash,
        session_id_hash,
        0, // sender_name_hash: credit only
    ]
}
