# nfa-attest

Proof of naira payment for **any** P2P platform, OTC desk or wallet. It is verify-only: it holds no
funds and has no admin. The platform keeps its users, its order book and its own escrow, and asks
this contract one question: did the naira for this order really arrive?

Flow:
- The platform signs `open_order(platform, order_id, terms)`. The terms say which bank, which recipient
  (salted alert-email hash and last 4 digits) and how much. If `add_offset` is set, the contract picks
  a unique amount (base + ₦1–999).
- The buyer pays at their bank. The recipient's bank sends a DKIM-signed credit alert.
- Anyone (usually the merchant's Teller) calls `submit_proof(platform, order_id, circuit_id, proof, public_inputs)`.
  `nfa_interface::verify_naira_payment` checks the following against the order:
  - bank key in the registry;
  - credit kind;
  - exact amount;
  - recipient binding;
  - reference, when the template exposes it;
  - alert dated after the order.
- The order becomes `Verified` and `payment_verified` is emitted. The platform releases from its own
  escrow on that event, either directly or through the NFA API webhook.
- `cancel_order` (platform auth) frees the amount.

What no single platform can build alone:
- **One alert, one order, everywhere.** The nullifier is consumed in the shared `nfa-verifier` set,
  which `nfa-escrow` and `nfa-match-fund` use too. An alert that verified an order here is refused on
  every other platform and app.
- **One open amount per recipient, across platforms.** The index is
  `OpenAmount(sha256(bank, email_hash, last4), amount)`. While one platform has a ₦50,248 order open
  to a merchant, no other platform can open the same amount to the same merchant, so a single alert
  can't be steered to a look-alike order.
- **A public record.** `order`, `verification`, `is_verified`, `platform_stats` and `totals` are all views. `order_for_amount` lets the merchant's Teller find which order an incoming alert pays.

The contract must be allowlisted as a nullifier consumer on nfa-verifier (a multisig admin call), or
`submit_proof` fails with `NotAConsumer`.

Cost of one real TestBank proof through the real verifier (test env): CPU 81,917,450 instructions,
memory 3,833,897 bytes.

```sh
cargo test -p nfa-attest   # 12 tests, incl. a real proof verifying an order
```
