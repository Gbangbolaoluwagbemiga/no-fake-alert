# Which Nigerian banks could be added next? (2026-12-26)

Desk research from public sources, to decide which bank to add after GTBank and Opay. **Nothing here
makes a bank supported.** That still needs one real alert (docs/ADD_A_BANK.md), because a circuit
checks the exact signed bytes and pins the exact key.

## What was found

| Bank | Emails alerts? | Reported sender and subject | Signing keys on the bank's domain (live DNS) | Likely proof |
|---|---|---|---|---|
| Access | Yes, per samples [1][2] | `no_reply@accessbankplc.com`, `AccessAlert Transaction Alert [Credit: 30,000.00 NGN]` | 9 found, e.g. `selector1`, `s1`, `nc2048` | **Header-only**: type and amount are in the Subject |
| Zenith | Yes, free, per its FAQ (search extract) [3] and a sample [1] | `ebusinessgroup@zenithbank.com`, `ZENITH BANK TRANSACTION ALERT[DEBIT:NGN53.75]` | 7 found, e.g. `selector1`, `krs`, `zenith` | **Header-only**, same reason |
| UBA | Yes, per a sample [1] | `UBA.Alert@ubagroup.com`, `UBA DEBIT Transaction Notification`; HTML table | 10 found, e.g. `selector1`, `fnc` | Body |
| First Bank | Yes, automatic and free, per its site (search extract) [4] | Sender not confirmed; one parser reads `Amount: 200.00 CR` [5] | 6 found, e.g. `dkim`, `s1024` | Body |
| Kuda | Yes: "transaction alerts ... include debit and credit alerts" [6]; no SMS alerts [7] | Addresses ending in `kuda.com`; layout unknown | 5 on `kuda.com`; none found by name on `alerts.kuda.com` | Unknown |
| Moniepoint | Yes, but may need switching on: Settings → Notification Preferences [8][9] | Unknown | 4 found, e.g. `mta`, `google` | Unknown |
| PalmPay | **No evidence found** | Unknown | 1 (`default`) | Unknown |

The amounts above are from published samples, not from anyone's private alert.

## How far to trust it

- **Source [1] is the strongest lead.** It is a test file its author says was rebuilt from screenshots of real
  alerts. Its Opay and GTBank samples match the real alerts checked for this project (sender,
  subject, field names). For Access, the title of source [2] shows the same subject pattern independently.
- **Layouts copied from other projects aren't enough.** Two public parsers describe Zenith's body
  differently, one as a sentence and one as a table.
- **A key in DNS doesn't show which key signs alerts,** or whether `to`, `subject` and `date` are
  signed. Only a real alert does.
- Pages from Zenith, First Bank and Moniepoint refused automated reading, so those rows rest on search
  extracts.

## Shared provider keys

Some banks publish an email provider's key under their own domain, and the provider reuses that key:

- `nc2048` (Netcore) is the **same key** on `opay-nigeria.com`, `kuda.com`, `kudabank.com`,
  `fairmoney.io` and `sterling.ng`. It is the key Opay's alerts are signed with.
- `pepipost` is the same key on `ubagroup.com`, `firstbanknigeria.com`, `fidelitybank.ng`,
  `unionbankng.com` and `polarisbanklimited.com`.

This doesn't let one bank's proof pass as another's: the circuit and the registry pin the signed `d=`
and the From domain as well as the key. It does mean that Opay proofs trust Netcore, not only Opay, to
sign as `opay-nigeria.com` only for Opay.

## Order to try

*Update, 2026-12-27: a real Zenith alert showed that `To:` isn't signed, so Zenith needed a body proof after all (D-049). The Subject was as expected. The list below is as written before that.*

1. **Access and Zenith.** With the amount in a signed Subject they could use the small, fast circuit
   TestBank uses, and `nfa-interface` already accepts a credit proof bound by `To:` alone. No contract
   change is expected.
2. **First Bank, UBA and Kuda.** They email alerts, but would probably need a body circuit like GTBank's.
3. **Moniepoint,** once email alerts are switched on and one arrives.
4. **PalmPay,** only if a customer can show an emailed alert.

## Sources

1. https://github.com/apostleoffinance/IPILE/pull/92 (`backend/tests/test_gmail_real_provider_templates.py`)
2. https://www.scribd.com/document/687807969/AccessAlert-Transaction-Alert-Debit-20-026-88-NGN (title only)
3. https://www.zenithbank.com/customer-service/faqs/
4. https://www.firstbanknigeria.com/personal/ways-to-bank/online-security/
5. https://github.com/kaosi-anikwe/monimata (`apps/api/app/services/ingestion/banks/firstbank/email.py`)
6. https://www.kuda.com/scam-awareness/
7. https://help.kuda.com/en/articles/8943221-protect-yourself-from-fake-transaction-alerts
8. https://support.moniepoint.com/topics/account-information-and-updates-234/why-was-i-debited-for-sms-charges-after-turning-off-sms-notifications-862
9. https://unleash.com.ng/enable-email-alerts-moniepoint-app/ (third-party guide)

Keys: https://archive.prove.email and `dig TXT <selector>._domainkey.<domain>`, 2026-12-26.
