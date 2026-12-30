# Architecture

## Components

```
                 ┌──────────── merchant's machine ─────────────┐
 bank alert ───▶ │ Teller: inbox (folder | IMAP) → DKIM check → │
 (DKIM email)    │ template parse → match deal by exact amount  │
                 │ → native proof (bb) → release_with_proof     │──┐
                 │ + heartbeat, auto-flag, Telegram chat        │  │
                 └──────────────────────────────────────────────┘  │
                                                                    ▼
 browser: web app (Next.js) ── passkey smart account ──▶ Stellar testnet (Soroban)
   └ in-browser prover (noir_js + bb.js, Web Worker)        ├─ nfa_escrow       ads, deals, states, reputation
                                                            ├─ nfa_arbitration  bonded disputes, arbiters
 API (Railway): demo desk + its Teller, TestBank,           ├─ nfa_verifier     UltraHonk verify + global nullifiers
   fee relayer, faucet, indexer (getEvents → Postgres),     ├─ nfa_registry     bank DKIM keys, timelocked
   sell desk, match fund demo, ID check, CBN rate           └─ nfa_match_fund   second app on the same proofs
 SDK (TS) · nfa-interface (Rust) · nfa-mcp · checkout widget · template kit
```

**Platform layer (D-030).** `nfa_attest` is a sixth contract that holds no funds and has no admin.
Any P2P platform opens an order (`open_order`) and learns when it's paid, by an on-chain read
(`is_verified`) or a signed webhook from the API's `/v1`. Teller in any-platform mode
(`ACCOUNT_LAST4` set) finds the order an alert pays with `order_for_amount`, proves it and calls
`submit_proof`. The nullifier set lives in the verifier, so one alert pays one order or deal
across every platform and the escrow (T38). The marketplace (`nfa_escrow`) is the reference app.

**Only `nfa_verifier` knows about the proof system.** The escrow, the match fund and `nfa_attest` call
`verify_naira_payment` (from `nfa-interface`), which in turn:
- asks the verifier to check the proof and decode its 14 public outputs;
- asks the registry whether the key and both domains were valid at the alert's timestamp;
- checks the outputs against what the caller expects (amount, recipient, reference, date).

Swapping the proof system would touch only the verifier.

## The circuit's public outputs

`key_hash`, `dkim_domain_hash`, `from_domain_hash`, `to_hash` (salted), `nullifier` (hash of the
DKIM signature), `kind`, `amount_kobo`, `reference`, `account_last4`, `timestamp`,
`recipient_last4`, `recipient_name_hash`, `session_id_hash`, `sender_name_hash`.

Everything else in the email (other headers, the body, the full address) stays a private
input on the device that proves it (T20).

## Deal flows

The escrow knows two roles: the **locker** holds the USDC and the **payer** sends naira.
`take_ad` sets the deal's naira recipient from whoever receives the naira (T34):
- **Buy USDC (user pays naira):** the merchant is the locker, and the recipient is the ad's account.
- **Sell USDC (user receives naira):** the user is the locker, and they supply their own account.

```
take_ad ─▶ Funded ──credit proof──────────────────────────────▶ Released (to payer)
             │  └─pay_by + grace pass, no proof──▶ refund_expired ──▶ Refunded (to locker)
             │
             └─debit proof (claim_paid)──▶ PaidClaimed
                    │  ├─credit proof ─────────────────────────▶ Released
                    │  ├─locker releases by hand ───────────────▶ Released
                    │  ├─default_ok (window passed; Teller mode: Teller was live) ─▶ finalize_default ─▶ Released
                    │  └─24h (30 min on testnet) and !default_ok ─▶ escalate ─┐
                    └─flag_not_received (bond) ─────────────────────┴─▶ Disputed
                                   payer matches bond ─▶ arbiter assigned ─▶ rule ─▶ Resolved
                                   payer doesn't ─▶ default_ruling (locker wins)
                                   late credit proof ─▶ Released, bonds returned, close_dispute(LateCredit)
```

The exact `default_ok` rules (CLAUDE.md §1.1a) are implemented in `nfa-escrow::can_finalize_default`:
- **Teller mode:** the deal defaults only if Teller was provably alive after the moment it should have auto-flagged and didn't flag (T25, T28).
- **Classic mode:** the window simply passes.

## Who holds which key

| Key | Holder | Can |
|---|---|---|
| Passkey (smart account signer) | The user's device | Everything for their own account. The relayer only pays fees for allowlisted calls (T22) |
| Merchant key | The merchant | Ads, liquidity, `release_manual` |
| Teller key (`teller_signer`) | Teller's config on the merchant's machine | `heartbeat` and `flag_not_received` only (T32). Releases need a proof, which anyone may submit |
| Arbiter key | Arbiter | `rule`, only on disputes assigned to them |
| Admin (registry, verifier) | Deployer (testnet) | Timelocked key and circuit changes, immediate revoke. It can't touch deals, and the escrow's verifier and registry are locked (D-024) |

## Privacy

- **Proving is local.** It runs in the browser (Web Worker) or on the merchant's machine (Teller). Real emails never go to a server.
- **The recipient's alert address is on-chain only as a salted hash.** The salt stays with the recipient. For sell deals it lives in the seller's browser.
- **No email content is logged.** Teller and the API log steps, amounts and hashes only. imapflow's logger is off.

## Off-chain services and what they're trusted with

- **API desk and Teller:** they hold demo keys for a fictional bank. They're trusted with nothing a real merchant would hand over.
- **Relayer:** pays fees. It can refuse service but can't change what a user signed.
- **Indexer:** a convenience. The web app reads deal state from the chain directly.
- **ID check:** Didit on the hosted site; a typed name, labelled MOCK, only on a local run without Didit keys. It returns only a verified flag, never the name.
