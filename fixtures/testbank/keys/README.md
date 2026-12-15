# TESTBANK DKIM key: PUBLIC TEST KEY

This is the signing key of **TestBank**, a fictional bank that exists only so anyone can test
No Fake Alert end to end. It is committed **on purpose** and is **not a secret**:

- Anyone can sign TESTBANK alerts with it. That is the point: judges and developers generate
  real DKIM-signed alerts locally (`pnpm testbank credit ...`) without a Nigerian bank account.
- Its public key is registered in `nfa-registry` on **testnet only**, as bank `TESTBANK`. It can
  only release testnet deals made against that entry. It will never be registered on mainnet.
- Real bank DKIM keys are public DNS records; their private keys belong to the banks and never
  come near this repo.

Files: `nfa2026.testbank-public-test-key.private.pem` (signing key), `nfa2026.public.pem`, and
`nfa2026._domainkey.alerts.testbank.nfa.txt` (the DNS TXT record the bank would publish).
See docs/DECISIONS.md D-006.
