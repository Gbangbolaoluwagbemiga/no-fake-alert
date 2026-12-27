# Bank support matrix

A bank is supported only when a real alert has been checked (Gate 0, CLAUDE.md section 6) and a
template plus circuit exist for it. Nothing here is assumed from a bank's reputation.

| Bank | Status | DKIM `d=` | Key | Binding | Proof | Notes |
|---|---|---|---|---|---|---|
| TestBank (fictional) | **Supported** (testnet) | `alerts.testbank.nfa` | RSA-2048, `s=nfa2026`, in the on-chain registry | `ToAddress` | header-only | Lets anyone run the full flow. Its private key is a public test key (D-006). |
| GTBank | **Supported on testnet (credit alerts)**: Gate 0 passed 2026-12-22; circuit `gtbank_credit` and key registered (docs/EVIDENCE.md); proves natively in Teller and in the browser on /verify (BENCHMARKS.md) | `gtbank.com` (bank-owned; `s=mail4`) | **RSA-1024** (weaker than 2048; see below) | `ToAddress` (`to` is in `h=`) | body (amount and credit/debit are only in the signed HTML body) | One real credit alert checked locally with `nfa template test`: signature verifies with the public DNS key, body hash `bh=` verifies, no `l=` tag, no duplicate headers. GTBank's mailer moves one soft line break between alerts; the circuit has accepted any position since 2026-12-26 (`gtb_cred2`, D-045). |
| Opay | **Supported on testnet (debit alerts)** (in deals and on /verify; Gate 0 passed 2026-12-24; circuit `opay_debit` and key registered, escrow v0.6.0 accepts them, D-042, docs/EVIDENCE.md). A real ₦208 transfer was claimed on-chain on 2026-12-26 ([`1ee14a27…f01e`](https://stellar.expert/explorer/testnet/tx/1ee14a272cf858030bcb2f011998db8564b1a8da18889bf464f18092808bf01e)), and a ₦1,025 one on escrow v0.7.0 ([`7b5997f9…656f`](https://stellar.expert/explorer/testnet/tx/7b5997f9ecabca0347a61fbb2aaf62fdd74781bebcefa60138eafb08d6ff656f)). Credit alerts not checked yet | `opay-nigeria.com` (bank-owned; `s=nc2048`). A second signature by Opay's email provider (`env.etransmail.com`) is never used (T27) | RSA-2048 | debit: recipient's account digits **and** name in the signed body (`BodyAccount`); `to` is in `h=` | body (Subject is always "Transfer Successful"; recipient, amount and time are only in the signed HTML body) | `date` is **not** in `h=`: the time comes from the signed body's Transaction Date row (Lagos time). One real debit alert checked locally: signature verifies with the public DNS key, body hash verifies, no `l=`. Names over 37 characters aren't supported yet. |
| Kuda | Open for testing: not supported, no real alert checked yet | – | – | – | – | |
| Moniepoint | Open for testing: not supported, no real alert checked yet | – | – | – | – | |
| Access Bank | **Beta, credit alerts** (D-048): a proof can be made on /verify and checked on Stellar, but **can't pay anything**. No real alert checked yet | `accessbankplc.com` (expected) | None registered. Its DNS has 1024- and 2048-bit keys, so there is a circuit for each | `ToAddress` | header-only | Subject from one published sample: `AccessAlert Transaction Alert [Credit: 30,000.00 NGN]` |
| Zenith Bank | **Beta on testnet (credit alerts)** (D-049): one real alert checked on 2026-12-27; circuit `zenith_credit` and key registered, so a proof gets a receipt and can pay a platform order. Not yet for escrow deals through Teller or for ads | `zenithbank.com` (bank-owned; `s=selector1`) | RSA-2048, in the on-chain registry | Account holder: the name and the 6 account digits the alert shows, as a salted hash (`to` is **not** in `h=`) | body, with the amount and type from the signed Subject | `ZENITH BANK TRANSACTION ALERT[CREDIT:NGN<amount>]`. Signature and `bh=` verify with the public DNS key; no `l=`, no duplicate headers; Date is signed. The account is masked as `123****789`, so there is no full last 4 |
| UBA | Open for testing: not supported, no real alert checked yet | – | – | – | – | |
| First Bank | Open for testing: not supported, no real alert checked yet | – | – | – | – | |
| PalmPay | Open for testing: not supported, no real alert checked yet | – | – | – | – | |

**"Beta" means two different things here.**
- **Access:** the circuits are registered on testnet, but come from published samples
  ([sources](research/2026-12-26-bank-email-alerts.md)). No Access key is in `nfa_registry`, so no contract
  accepts its proofs as payment, Teller ignores them, and the API gives them no receipt. It needs one real alert.
- **Zenith:** the circuit was built from a real alert and the bank's key is registered, but only **one** alert
  from one account has been checked. Another account type or a changed layout could be refused. A refusal costs
  a retry; it can't release money.

Zenith shows why a real alert comes first: its published sample got the Subject right, but the first beta relied
on a signed `To:`, which Zenith doesn't sign, so it would have refused every real alert.

**Zenith's key may sign staff mail too.** `selector1` is the usual name for a Microsoft 365 signing key, so the
circuit accepts only mail from `ebusinessgroup@`.

"Open for testing" means anyone can load an alert from that bank on
[/verify](https://no-fake-alert.vercel.app/verify) and see whether the bank can be added. It reads the
email in the browser and gives a report with no personal details to share. It proves no payment: that
needs the bank's own template, circuit and registered key.

Which bank looks easiest to add next, from public sources:
[docs/research/2026-12-26-bank-email-alerts.md](research/2026-12-26-bank-email-alerts.md).

**Opay's key is its email provider's.** `nc2048` is Netcore's key, and at least four other domains
publish the same one (`kuda.com` and `sterling.ng` among them). Another bank's email still can't pass as
Opay's, because the signed `d=` and the From domain are pinned too. But Opay proofs trust Netcore, as
well as Opay, to sign as `opay-nigeria.com` only for Opay.

What a bank needs (from the Gate 0 checklist): a `DKIM-Signature` whose `d=` is the bank's own
domain (never a shared provider such as amazonses.com, T27), `h=` covering from, subject, date
and to, no `l=` tag, and the signed `To:` address, the account digits, or the holder's name with the visible
digits in the signed body to bind the recipient (T30). Banks that fail any of these are listed here with the reason.

## GTBank: Gate 0 result (2026-12-22)

Checked on the owner's machine with `nfa template test --dns`; the email stays in `~/nfa-private/`
and nothing from it is in this repo. Only structure is recorded here.

- **Signature:** one `DKIM-Signature`, `d=gtbank.com`, `s=mail4`, `a=rsa-sha256`,
  `c=relaxed/relaxed`, no `l=`. `h=` covers `from`, `to`, `subject`, `date` (plus
  `content-type`, `content-transfer-encoding`, `message-id` and others). The key at
  `mail4._domainkey.gtbank.com` is public DNS.
- **Key size: 1024-bit RSA.** Supported (CLAUDE.md 4.1 hardening 7) but weaker than 2048; the
  registry stores the key size and this page flags it.
- **Subject:** a fixed "Transaction Notification" for every alert: no amount, no type. So a
  header-only proof isn't possible and GTBank needs a **body proof**.
- **Body:** a single `text/html` part, quoted-printable, about 8.8 KB, in a fixed table layout.
  The credit/debit sentence, the masked account, the amount (`NGN` then whole naira, no kobo),
  the value date and the time are in the signed body. The amount sits about 4.6 KB before the
  end of the body; the credit/debit sentence about 6.5 KB before it. That tail is what the
  circuit must hash (partial SHA-256, the prefix precomputed outside the circuit).
- **Free text inside the body:** the Description and Remarks cells carry narration chosen by the
  sender. The circuit must read the amount and type only from the bank's fixed table cells, and
  must refuse a value cell that contains `<` or `>`, so a sender can't write a fake
  "Amount" row into the narration.
- **Amount format:** whole naira, digits only, with no thousands comma (a real ₦1,025 alert was proven on testnet on 2026-12-26, and a real five-digit alert passes the circuit locally; six digits and more not seen yet). NFA's unique amounts are whole naira too (offset ₦1–₦999 on a
  whole-naira base), so they fit.
- **Recipient binding:** `To:` is signed, so `ToAddress` binding (T30) works; the masked account
  digits in the body are a second check.

## GTBank: the circuit (`gtbank_credit`, 2026-12-22)

- **What it proves:** the DKIM signature (RSA-1024, `d=gtbank.com`) over the signed headers; that
  the body's SHA-256 equals the signed `bh=`; and, inside that signed body, the bank's fixed
  CREDIT sentence and account row (569 bytes, checked byte for byte; only the soft line break
  inside the sentence may move, D-045), then the fixed Amount row
  (87 bytes) with a whole-naira amount. Outputs as every credit template: amount in kobo, last 4,
  Date, salted `To:` hash, nullifier, key and domain hashes.
- **Partial SHA-256:** the body before the CREDIT sentence (whole 64-byte blocks) is hashed outside
  the circuit and enters as a midstate; the circuit hashes only the tail (at most 4,096 bytes).
- **Why sender text can't fake it:** the CREDIT sentence must start in the first 2,048 bytes of the
  body, before any cell the sender writes; the Amount label must occur exactly once in the tail; the
  amount cell holds digits only, with no leading zero. Tests: T48, T49 in docs/THREAT_MODEL.md.
- **Not covered:** debit alerts (no GTBank debit alert has been checked yet), and kobo amounts
  (GTBank prints whole naira; NFA's unique amounts are whole naira).
- **If GTBank changes its layout,** the literals stop matching and proofs fail closed: nothing is
  accepted wrongly, the template needs an update.
