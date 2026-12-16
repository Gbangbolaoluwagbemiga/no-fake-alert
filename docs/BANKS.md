# Bank support matrix

A bank is supported only when a real alert has been checked (Gate 0, CLAUDE.md section 6) and a
template plus circuit exist for it. Nothing here is assumed from a bank's reputation.

| Bank | Status | DKIM `d=` | Key | Binding | Proof | Notes |
|---|---|---|---|---|---|---|
| TestBank (fictional) | **Supported** (testnet) | `alerts.testbank.nfa` | RSA-2048, `s=nfa2026`, in the on-chain registry | `ToAddress` | header-only | Lets anyone run the full flow. Its private key is a public test key (D-006). |
| GTBank | Not verified yet | – | – | – | – | Gate 0 header check pending (owner). |
| Opay | Not verified yet | – | – | – | – | Gate 0 header check pending (owner). |
| Kuda | Not verified yet | – | – | – | – | |
| Moniepoint | Not verified yet | – | – | – | – | |
| Access Bank | Not verified yet | – | – | – | – | |
| Zenith Bank | Not verified yet | – | – | – | – | |
| UBA | Not verified yet | – | – | – | – | |
| First Bank | Not verified yet | – | – | – | – | |
| PalmPay | Not verified yet | – | – | – | – | |

What a bank needs (from the Gate 0 checklist): a `DKIM-Signature` whose `d=` is the bank's own
domain (never a shared provider such as amazonses.com, T27), `h=` covering from, subject, date
and to, no `l=` tag, and either the signed `To:` address or the account digits in the signed
body to bind the recipient (T30). Banks that fail any of these are listed here with the reason.
