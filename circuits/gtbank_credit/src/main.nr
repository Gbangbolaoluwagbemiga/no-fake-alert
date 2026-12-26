//! GTBank credit alert ("GeNS" Transaction Notification): body proof, ToAddress binding.
//!
//! GTBank signs with d=gtbank.com and a 1024-bit key (weaker; docs/BANKS.md). Its Subject is
//! always "Transaction Notification", so credit/debit and the amount are read from the signed
//! HTML body (quoted-printable, relaxed canonicalisation). Gate 0 result: docs/BANKS.md.
//!
//! How the body is trusted:
//! 1. The prover hashes the body's first blocks outside the circuit; the circuit finishes
//!    SHA-256 over the tail and requires it to equal the signed `bh=` (`nfa_lib::body`).
//! 2. The tail must start before the bank's fixed sentence "We wish to inform you that a
//!    CREDIT transaction occurred", and that sentence must sit within the first
//!    CREDIT_MAX_OFFSET bytes of the body. Only bank-written text (the greeting with the
//!    account holder's name) comes before it; sender-written narration appears only later,
//!    in the Description and Remarks cells, so a sender can't plant a fake copy there.
//! 3. From that sentence to the masked account number the body is fixed template: it is
//!    checked byte for byte, so the four account digits read are the real ones. Only the
//!    soft line break inside the sentence may move (D-045).
//! 4. The Amount row is the bank's fixed row: the circuit checks its label and cells, and the
//!    label line occurs exactly once in the tail, so a narration can't add a second one.
//!    The amount is whole naira (GTBank shows no kobo for whole amounts) and must be digits
//!    only, followed by the cell's closing tag.

use nfa_lib::{
    address::{domain, extract_address},
    body::{base64_digest, count_literal, sha256_tail},
    bytes::{assert_bytes_at, is_digit, lower_window, parse_digits, window},
    date::parse_date,
    dkim::{
        assert_algorithm_and_canonicalization, assert_dkim_field, assert_no_length_tag,
        assert_signed_headers, assert_tag,
    },
    hash::{hash_string, TAG_DKIM_DOMAIN, TAG_FROM_DOMAIN, TAG_TO_ADDRESS},
    header::{assert_header_field, line_break_prefix},
    KEY_LIMBS_1024,
    KIND_CREDIT,
    NUM_OUTPUTS,
    rsa::verify_dkim_1024,
    Sequence,
};

global MAX_HEADER: u32 = 1536;
global MAX_DKIM: u32 = 512;
global MAX_ADDRESS: u32 = 64;
global MAX_TAIL: u32 = 4096;
global MAX_PADDED: u32 = 4224; // MAX_TAIL + 72, rounded up to whole 64-byte blocks
global CREDIT_MAX_OFFSET: u32 = 2048;
global MAX_AMOUNT_DIGITS: u32 = 10;

/// The bank's fixed sentence, without the quoted-printable soft line break ("=" CRLF) that
/// GTBank's mailer puts somewhere inside it. Where the break falls depends on the mailer's line
/// limit (two positions seen on real alerts), so the prover says where it is (`wrap_at`).
global CREDIT_SENTENCE: [u8; 81] = "We wish to inform you that a CREDIT transaction occurred on your account with us."
    .as_bytes();
global SOFT_BREAK: [u8; 3] = "=\r\n".as_bytes();
/// The sentence as it appears in the body, break included.
global WRAPPED_LEN: u32 = 84;
/// From the end of that sentence to the masked account number (bank template).
global SENTENCE_TO_ACCOUNT: [u8; 485] = "\r\n </td>\r\n </tr>\r\n <tr>\r\n <td colspan=3D\"10\">\r\n &nbsp;\r\n </td>\r\n </tr>\r\n <tr>\r\n <td colspan=3D\"10\">\r\n The details of this transaction are shown below:\r\n </td>\r\n </tr>\r\n <tr>\r\n <td colspan=3D\"10\"></td>\r\n </tr>\r\n <tr>\r\n <td colspan=3D\"10\">\r\n <h4>\r\n <u>Transaction Notification</u>\r\n </h4>\r\n </td>\r\n </tr>\r\n <tr>\r\n <td>\r\n <table width=3D\"1520px\" border=3D\"0\">\r\n <tr>\r\n <td width=3D\"130\">\r\n Account Number\r\n </td>\r\n <td width=3D\"10\">\r\n :\r\n </td>\r\n <td colspan=3D\"8\" width=3D\"549\">\r\n ******"
    .as_bytes();
/// The Amount row up to the value: label cell, ':' cell, then "NGN&nbsp;".
global AMOUNT_ROW: [u8; 87] = "<td width=3D\"130\">\r\n Amount\r\n </td>\r\n <td>\r\n :\r\n </td>\r\n <td colspan=3D\"8\">\r\n NGN&nbsp;"
    .as_bytes();
/// Closes a value cell.
global CELL_END: [u8; 8] = "\r\n </td>".as_bytes();
/// The Amount label line; must appear exactly once in the tail.
global AMOUNT_LABEL: [u8; 11] = "\r\n Amount\r\n".as_bytes();

/// Asserts that CREDIT_SENTENCE sits at `at` with exactly one soft break, before its byte
/// `wrap_at`. A soft break means nothing in quoted-printable, so its position can't change what
/// the email says; every byte of the sentence, "CREDIT" included, is still checked.
fn assert_wrapped_sentence<let N: u32>(tail: [u8; N], at: u32, wrap_at: u32) {
    assert((wrap_at >= 1) & (wrap_at < CREDIT_SENTENCE.len()), "bad line break position");
    assert(at + WRAPPED_LEN <= N, "literal out of range");
    let mut before = true; // still in front of the break
    for i in 0..WRAPPED_LEN {
        let starts = i == wrap_at;
        before = before & !starts;
        let mut expected: u8 = 0;
        if i < CREDIT_SENTENCE.len() {
            if before {
                expected = CREDIT_SENTENCE[i];
            }
        }
        if starts {
            expected = SOFT_BREAK[0];
        } else if i == wrap_at + 1 {
            expected = SOFT_BREAK[1];
        } else if i == wrap_at + 2 {
            expected = SOFT_BREAK[2];
        } else if !before {
            if i >= 3 {
                expected = CREDIT_SENTENCE[i - 3];
            }
        }
        assert(tail[at + i] == expected, "not GTBank's CREDIT sentence");
    }
}

fn main(
    header: BoundedVec<u8, MAX_HEADER>,
    modulus: [Field; KEY_LIMBS_1024],
    redc: [Field; KEY_LIMBS_1024],
    signature: [Field; KEY_LIMBS_1024],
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
    date_field: Sequence,
    date_has_weekday: bool,
    date_day_len: u32,
    body_state: [u32; 8],
    body_len: u32,
    tail: [u8; MAX_TAIL],
    tail_len: u32,
    credit_at: u32,
    wrap_at: u32,
    amount_at: u32,
    amount_len: u32,
    to_salt: Field,
) -> pub [Field; NUM_OUTPUTS] {
    let h = header.storage();

    // 1. GTBank signed exactly these header bytes (T1-T3).
    let dkim_check = verify_dkim_1024(header, modulus, redc, signature);

    // 2. DKIM-Signature: last signed line, rsa-sha256, relaxed, no l= (T4), one signed
    //    from/to/subject/date line each (T5, T6, T30).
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
    let from =
        extract_address::<MAX_HEADER, MAX_ADDRESS>(header, from_field, from_start, from_address);
    let (from_domain, from_domain_len): ([u8; MAX_ADDRESS], u32) = domain(from);
    let from_domain_hash =
        hash_string::<MAX_ADDRESS, 3>(TAG_FROM_DOMAIN, from_domain, from_domain_len, 0);

    // 4. To: who was credited, salted (T30).
    let to_start = assert_header_field(header, pre, to_field, "to:".as_bytes());
    let to = extract_address::<MAX_HEADER, MAX_ADDRESS>(header, to_field, to_start, to_address);
    let to_hash = hash_string::<MAX_ADDRESS, 3>(TAG_TO_ADDRESS, to.bytes, to.len, to_salt);

    // 5. Date header: when the bank sent it (T8 is checked on-chain against the order).
    let date_start = assert_header_field(header, pre, date_field, "date:".as_bytes());
    let date_len = date_field.end() - date_start;
    let timestamp = parse_date::<40>(
        window(h, date_start, date_len),
        date_len,
        date_has_weekday,
        date_day_len,
    );

    // 6. Subject: GTBank's transaction alert, nothing else (marketing mail can't be used).
    let subject_start = assert_header_field(header, pre, subject_field, "subject:".as_bytes());
    let subject = "Transaction Notification".as_bytes();
    assert(subject_field.end() - subject_start == subject.len(), "not a GTBank transaction alert");
    assert_bytes_at(h, subject_start, subject);

    // 7. The signed body hash (bh=), and the tail that ends in it.
    assert_tag::<MAX_HEADER, 3, 64>(header, dkim_field, bh_value, [98, 104, 61]); // "bh="
    assert(bh_value.length == 44, "bh= must be a SHA-256 digest");
    let bh: [u8; 44] = window(h, bh_value.index, 44);
    let digest = sha256_tail::<MAX_TAIL, MAX_PADDED>(body_state, tail, tail_len, body_len);
    assert(digest == base64_digest(bh), "body does not match the signed body hash");

    // 8. The fixed CREDIT sentence, early in the body, then fixed template to the account.
    assert(
        credit_at + WRAPPED_LEN + SENTENCE_TO_ACCOUNT.len() + 4 + CELL_END.len() <= tail_len,
        "credit sentence outside the tail",
    );
    assert(
        (body_len - tail_len) + credit_at < CREDIT_MAX_OFFSET,
        "credit sentence too late in the body",
    );
    assert_wrapped_sentence(tail, credit_at, wrap_at); // the fixed "CREDIT" decides the kind (rule 5)
    assert_bytes_at(tail, credit_at + WRAPPED_LEN, SENTENCE_TO_ACCOUNT);
    let account_at = credit_at + WRAPPED_LEN + SENTENCE_TO_ACCOUNT.len();
    let account_last4 = parse_digits::<MAX_TAIL, 4>(tail, account_at);
    assert_bytes_at(tail, account_at + 4, CELL_END);

    // 9. The Amount row: after the account, exactly one in the tail, whole naira.
    assert(amount_at > account_at, "amount row before the account row");
    assert(count_literal(tail, tail_len, AMOUNT_LABEL) == 1, "Amount row must appear exactly once");
    assert((amount_len >= 1) & (amount_len <= MAX_AMOUNT_DIGITS), "bad amount length");
    let value_at = amount_at + AMOUNT_ROW.len();
    assert(value_at + amount_len + CELL_END.len() <= tail_len, "amount outside the tail");
    assert_bytes_at(tail, amount_at, AMOUNT_ROW);
    let digits: [u8; MAX_AMOUNT_DIGITS] = window(tail, value_at, amount_len);
    let mut naira: u64 = 0;
    for j in 0..MAX_AMOUNT_DIGITS {
        if j < amount_len {
            assert(is_digit(digits[j]), "amount must be whole naira digits");
            naira = naira * 10 + (digits[j] - 48) as u64;
        }
    }
    assert(digits[0] != 48, "amount has a leading zero");
    assert_bytes_at(tail, value_at + amount_len, CELL_END);

    [
        dkim_check.key_hash,
        dkim_domain_hash,
        from_domain_hash,
        to_hash,
        dkim_check.nullifier,
        KIND_CREDIT,
        (naira * 100) as Field, // kobo
        0, // reference: GTBank's narration isn't a fixed field; orders match on the unique amount (T26)
        account_last4 as Field,
        timestamp as Field,
        0, // recipient_last4: debit only
        0, // recipient_name_hash: debit only
        0, // session_id_hash: debit only
        0, // sender_name_hash: not exposed by this template
    ]
}

fn wrapped_sentence(wrap_at: u32) -> [u8; 100] {
    let mut out: [u8; 100] = [0; 100];
    for i in 0..CREDIT_SENTENCE.len() {
        let at = if i < wrap_at { i } else { i + 3 };
        out[at] = CREDIT_SENTENCE[i];
    }
    for j in 0..3 {
        out[wrap_at + j] = SOFT_BREAK[j];
    }
    out
}

#[test]
fn test_credit_sentence_accepted_at_every_line_break() {
    for w in 1..CREDIT_SENTENCE.len() {
        assert_wrapped_sentence(wrapped_sentence(w), 0, w);
    }
}

#[test(should_fail_with = "not GTBank's CREDIT sentence")]
fn test_credit_sentence_break_must_be_where_the_prover_says() {
    assert_wrapped_sentence(wrapped_sentence(57), 0, 60);
}

#[test(should_fail_with = "not GTBank's CREDIT sentence")]
fn test_credit_sentence_with_one_letter_changed_rejected() {
    let mut s = wrapped_sentence(60);
    s[29] = 68; // "CREDIT" -> "DREDIT"
    assert_wrapped_sentence(s, 0, 60);
}

#[test(should_fail_with = "not GTBank's CREDIT sentence")]
fn test_credit_sentence_with_text_in_place_of_the_break_rejected() {
    let mut s = wrapped_sentence(57);
    s[57] = 78; // "=" CRLF -> "N" CRLF
    assert_wrapped_sentence(s, 0, 57);
}

#[test(should_fail_with = "bad line break position")]
fn test_credit_sentence_break_outside_the_sentence_rejected() {
    assert_wrapped_sentence(wrapped_sentence(57), 0, CREDIT_SENTENCE.len());
}
