//! Email address extraction from a signed From:/To: line.
//!
//! The mailbox is pinned to the end of the field: the value is either exactly the
//! address, or ends with `<address>`. The address charset excludes '<', '>', '"' and
//! spaces, so the address is always the text inside the *last* angle brackets, and a
//! display name like `"boss@bank.com" <me@evil.com>` can't be used to pick the wrong
//! address (zkemail.nr #74).

use crate::{bytes::{lower_window, to_lower, window}, Sequence};

pub struct Address<let M: u32> {
    /// Lowercased address bytes, zero past `len`.
    pub bytes: [u8; M],
    pub len: u32,
    /// Index of the single '@' inside `bytes`.
    pub at: u32,
}

fn is_address_char(c: u8) -> bool {
    let l = to_lower(c);
    ((l >= 97) & (l <= 122)) | ((c >= 48) & (c <= 57)) | (c == 46) | (c == 95) | (c == 45) | (c == 43)
        | (c == 37) | (c == 64) // a-z 0-9 . _ - + % @
}

pub fn extract_address<let N: u32, let M: u32>(
    header: BoundedVec<u8, N>,
    field: Sequence,
    value_start: u32,
    addr: Sequence,
) -> Address<M> {
    let h = header.storage();
    assert(addr.length >= 3, "address too short");
    assert(addr.index >= value_start, "address outside field");
    let addr_end = addr.end();
    let field_end = field.end();
    let bare = (addr.index == value_start) & (addr_end == field_end);
    if !bare {
        assert(h[addr.index - 1] == 60, "address must follow '<'"); // '<'
        assert(h[addr_end] == 62, "address must precede '>'"); // '>'
        assert(addr_end + 1 == field_end, "address must end the field");
    }
    let raw: [u8; M] = window(h, addr.index, addr.length);
    let mut ats: u32 = 0;
    let mut at: u32 = 0;
    for j in 0..M {
        if j < addr.length {
            assert(is_address_char(raw[j]), "invalid address character");
            if raw[j] == 64 {
                ats += 1;
                at = j;
            }
        }
    }
    assert(ats == 1, "address needs exactly one '@'");
    assert((at > 0) & (at + 1 < addr.length), "empty local part or domain");
    Address { bytes: lower_window(raw), len: addr.length, at }
}

/// The domain part (after '@') as its own zero-padded window.
pub fn domain<let M: u32, let D: u32>(a: Address<M>) -> ([u8; D], u32) {
    let len = a.len - a.at - 1;
    (window(a.bytes, a.at + 1, len), len)
}

#[test]
fn test_extract_bracketed_address() {
    let raw = "to:Ade Merchant <Ade.Shop@Example.com>\r\n".as_bytes();
    let storage: [u8; 64] = window(raw, 0, 38);
    let hv: BoundedVec<u8, 64> = BoundedVec::from_parts(storage, 38);
    // field = "to:Ade Merchant <Ade.Shop@Example.com>" (38 bytes), value starts at 3
    let a: Address<32> = extract_address(hv, Sequence { index: 0, length: 38 }, 3, Sequence { index: 17, length: 20 });
    assert(a.len == 20);
    assert(a.bytes[0] == 97); // lowercased 'A'
    let (d, dlen): ([u8; 32], u32) = domain(a);
    assert(dlen == 11);
    assert(d[0] == 101); // 'e'
}
