# LayoutBank (test fixture)

A fictional bank used only in tests. `credit-50013.eml` has the same HTML structure as
GTBank's "Transaction Notification" (see docs/BANKS.md), with made-up values, so CI can test
the body-proof circuit (`circuits/gtbank_credit`) without any real email.

- It is signed under **`layoutbank.test`**, never `gtbank.com`, with the 1024-bit key in this
  folder. The private key is a **public test key** on purpose (like TestBank's, D-006): it
  can sign LayoutBank fixtures and nothing else. No registry knows it, so its alerts prove
  nothing on testnet.
- Regenerate: `pnpm --filter @nofakealert/scripts layout-fixture`, then
  `prove-alert --template gtbank_credit --template-bank layoutbank.test …` for
  `contracts/fixtures/gtbank_credit`.
