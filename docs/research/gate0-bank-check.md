# Gate 0: bank alert email check (owner fills this in)

**Privacy rule:** only write what's asked below. No email addresses, names, account numbers, amounts or session IDs.
Don't paste the raw email anywhere. If you want Claude to check a raw email locally, save it as
`~/nfa-private/<bank>-<credit|debit>.eml` (outside this repo) and say so.

## How to look (Gmail)

1. Open a GTBank alert email (credit, then debit), then ⋮ (top right) → **Show original**.
2. Find the block(s) starting `DKIM-Signature:`. There may be more than one.
3. From each, copy only these tags: `d=`, `s=`, `a=`, `c=`, whether `l=` exists, and the `h=` list.
4. Repeat for Opay (then Kuda, Moniepoint, Access, Zenith, UBA, First Bank, PalmPay if you have their alerts).

Key size (public DNS, safe to run): `dig +short TXT <s>._domainkey.<d>`. Paste the output to Claude and it'll work
out whether it's 1024 or 2048 bits.

## Results

Copy this block once per email checked.

### <Bank>: <credit | debit>

| Check | Answer |
|---|---|
| Alerts arrive by email at all? | |
| Number of DKIM-Signature headers | |
| Signature 1: `d=` / `s=` / `a=` / `c=` | |
| Signature 1: `l=` present? | |
| Signature 1: `h=` list | |
| Signature 2 (if any): `d=` / `s=` | |
| Is a `d=` the bank's own domain (not amazonses.com, sendgrid.net, mailgun.org…)? Which one? | |
| `From:` domain | |
| Is `to` in `h=`? Does `To:` show your own address? | yes/no, yes/no |
| Subject contains the amount? credit/debit word? (describe the pattern, e.g. "Credit Alert: NGN x") | |
| Amount format in the email (e.g. `NGN 50,000.00`, `₦50,000.00`) | |
| Credit: receiving account shown masked? Pattern (e.g. `012****789`)? | |
| Debit: recipient's account last 4 or name shown? | |
| Narration/reference shown? Is it cut short? | |
| Debit: session ID shown? | |
| Date header present (and in `h=`)? | |
| Key size from `dig` | |

## What Claude will decide from this

- **Supported?** Needs a bank-owned `d=` signing at least `from`, `subject`, `date`, and either `to` in `h=`
  (ToAddress binding) or the account digits in the signed body (BodyAccount binding).
- **Header-only?** If the signed Subject has the amount and credit/debit, the proof is header-only (cheap: ~128k gates,
  ~4.5 s natively).
- **Debit protection?** Only if the debit alert shows the recipient's last 4 or name.
- The results go into `docs/BANKS.md` on Dec 14.
