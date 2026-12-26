# nfa-escrow

The No Fake Alert marketplace. It holds merchants' ads and liquidity, opens deals with a
unique naira amount, and releases USDC only on a verified bank-alert proof, by hand from
the locker, by default after the payer proves a debit, or by an arbiter's ruling.

Testnet: `CCBNUX6SELQH5PA2XJXGU7XGV64JBS5KQCZIHSBXTRS4GV77NX6OGEJV` (release v0.7.0: a grace period for late alerts and terms fixed per deal, D-046; before it v0.6.0 `CDPKONTY…4YVP`: debit proofs from the payer's own bank, D-042, and v0.4.2 `CCNJTA6N…W3Q6`: zero-knowledge proofs, staking tiers, EURC; built and hashed in GitHub Actions; v3 `CBRCERVB…H5OQPW` is retired).

| Group | Functions |
|---|---|
| Ads | `create_ad`, `deposit_liquidity`, `withdraw_liquidity` (unlocked only, T23), `deposit_bond_reserve`, `withdraw_bond_reserve`, `set_ad_active`, `set_teller_signer` |
| Deals | `take_ad` (the contract picks the unique offset, up to 2% of the deal between ₦99 and ₦999, and the reference; `NoFreeAmount` after 16 collisions, T36), `refund_expired` (only after `pay_by` plus `refund_grace`, T54) |
| Proofs | `release_with_proof` (credit, anyone may call; also settles PaidClaimed and Disputed deals: late credit, T29/T37), `claim_paid` (debit, binds the recipient, T31) |
| Protection | `heartbeat` (teller key only), `flag_not_received` (bonded), `finalize_default`, `escalate_to_arbiter`, `match_bond`, `apply_ruling` (arbitration contract only) |
| Locker | `release_manual` (locker only, never the teller key, T32) |
| Views | `get_deal`, `get_ad`, `ad_count`, `deal_count`, `get_reputation`, `open_deal_for_amount`, `teller_last_seen`, `is_nullifier_used`, `can_finalize_default`, `config` |
| Admin | `set_config`: the verifier, registry and arbitration can't be swapped (`ConfigLocked`); windows, bonds and fees have minimums and maximums (`BadConfig`), and changes apply to new deals only |

Both directions run on one engine: the contract knows only the **locker** (holds the USDC)
and the **payer** (sends naira). The naira recipient is stored per deal (T34).

```sh
cargo test -p nfa-escrow                                       # 51 tests, incl. one real UltraHonk proof
NFA_FUZZ_CASES=2000 cargo test --release -p nfa-escrow props   # deep property run
```

Error codes 1–37 map to text in [`packages/sdk/src/errors.ts`](../../packages/sdk/src/errors.ts).
