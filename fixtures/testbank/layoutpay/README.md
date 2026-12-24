# LayoutPay (test fixture)

A fictional bank used only in tests. `debit-50013.eml` has the same transfer rows as Opay's
"Transfer Successful" debit alert (see docs/BANKS.md), with made-up values, so CI can test
the body-proof circuit (`circuits/opay_debit`) without any real email.

- It is signed under **`layoutpay.test`**, never `opay-nigeria.com`, with the 2048-bit key in
  this folder. The private key is a **public test key** on purpose (like TestBank's, D-006):
  it can sign LayoutPay fixtures and nothing else. No registry knows it, so its alerts prove
  nothing on testnet.
- Like Opay, it doesn't sign the Date header; the time comes from the signed body.
- Regenerate: `pnpm --filter @nofakealert/scripts layout-fixture`, then
  `prove-alert --template opay_debit --template-bank layoutpay.test --name-salt 0xabc …` for
  `contracts/fixtures/opay_debit`.
