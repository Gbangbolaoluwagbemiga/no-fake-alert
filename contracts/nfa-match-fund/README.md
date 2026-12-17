# nfa-match-fund

A second, independent app built on `verify_naira_payment` (via `nfa-interface`). It shows that
the proof is a building block, not only a marketplace feature.

A sponsor funds a campaign (for example, a school) in USDC and promises to match naira donations.
- A donor `pledge`s and gets a reference.
- They pay the school's bank account.
- Anyone `settle`s with a proof of the school's credit alert. The contract checks:
  - amount, reference and recipient binding;
  - the shared nullifier.
- The matched USDC then goes **only** to the beneficiary.
- `close` returns the unspent budget after the deadline plus a grace period.

Testnet: `CB5OAAB6BSWUC67FHK4W6LP7V6HPMNRZAMUJWNVQRJDWJIDQT55SGBJA`. It's allowlisted as a nullifier consumer on nfa-verifier.

`match_for(kobo, rate, bps) = kobo × 10^7 × bps / (rate × 10000)`, rounded once (down).

```sh
cargo test -p nfa-match-fund   # 9 tests, incl. a real proof settling a pledge
```
