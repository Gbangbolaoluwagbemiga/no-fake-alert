# TestBank

A fictional bank (`alerts.testbank.nfa`) that sends **real DKIM-signed** RFC 5322 alert emails,
so anyone can run No Fake Alert end to end without a Nigerian bank account. Its RSA-2048
public key is in the on-chain registry as bank `TESTBANK`.

Its private key is a **public test key** (D-006). Anyone can sign TestBank alerts, and that's
the point of a test bank. Real banks' keys are entirely separate.

```sh
pnpm --filter @nofakealert/testbank testbank credit --deal 12 --out teller-inbox/   # signed credit alert for deal 12
pnpm --filter @nofakealert/testbank testbank debit --deal 12                         # debit alert (payer protection)
pnpm --filter @nofakealert/testbank testbank credit --deal 12 --tamper               # one digit edited after signing: must fail
```

Library: `signCreditAlert`, `signDebitAlert`, `tamperAmount`, `loadOrCreateKey`.
The layouts mimic a Nigerian bank alert's fields; the branding is fictional.
