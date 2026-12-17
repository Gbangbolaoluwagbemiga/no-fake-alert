# Threat model

Every row names the test(s) that check the defence. **Status** is honest: `tested` means a
named test fails if the defence is removed; `pending` means the defence is written but its
dedicated test isn't yet. Run them with:

```sh
cd contracts && cargo test --workspace      # contract tests (escrow, registry, verifier, arbitration)
cd circuits && nargo test --workspace       # circuit tests
pnpm -r test                                # prover, TESTBANK, Teller (T), API and SDK tests
pnpm --filter @nofakealert/web e2e          # browser e2e on testnet (W)
```

Test locations: `E` = `contracts/nfa-escrow/src/test.rs`, `EP` = `contracts/nfa-escrow/src/test/props.rs`,
`R` = `contracts/nfa-registry/src/test.rs`, `V` = `contracts/nfa-verifier/src/test.rs`,
`A` = `contracts/nfa-arbitration/src/test.rs`, `P` = `packages/prover/test/*.test.ts` (credit, debit, select),
`TB` = `apps/testbank/test/alert.test.ts`, `C` = `circuits/lib/src/*.nr`,
`T` = `apps/teller/test/*.test.ts` (pipeline, anomaly, autoflag, chat, imap), `API` = `apps/api/test/*.test.ts`, `W` = `apps/web/e2e/*.spec.ts` (Playwright, real testnet).

| # | Attack | Defence | Tests | Status |
|---|---|---|---|---|
| T1 | Photoshopped screenshot | Funds move only on a verified proof of a DKIM-signed email; there is no image or text input path | E `t03_rejected_proof_releases_nothing`; V `rejects_a_tampered_proof`; W `T1/T3: a forged TestBank alert fails the DKIM check in the browser` | tested |
| T2 | Spoofed bank SMS | SMS isn't an accepted input (same as T1: only DKIM email proofs) | as T1 | tested (structural) |
| T3 | Real email, one digit edited | DKIM RSA signature fails in the circuit; Teller rejects it before proving | T `T3: rejects an alert with one digit edited before proving anything`; API `tamperAmount edits exactly one digit of the amount, and the signature breaks`; W `full buy flow on testnet` (forged alert blocked on the live desk); P `T3: rejects an alert with one digit edited`; TB `breaks when one digit of the amount is edited (T3)`; C `test_parse_naira_rejects_edited_digit` | tested |
| T4 | Unsigned text appended (`l=`) | Circuit rejects any `l=` tag; header-only proofs never read the body | C `test_t4_length_tag_rejected`, `test_t4_length_tag_first_rejected`, `test_t4_length_tag_without_space_rejected` | tested |
| T5 | Duplicate headers | Exactly one signed line per required header (D-004) | C `test_t5_duplicate_from_rejected`, `test_t5_duplicate_subject_rejected`, `test_t5_duplicate_date_rejected`, `test_t30_duplicate_to_rejected`, `test_to_missing_from_signed_headers_rejected` | tested |
| T6 | Email from a marketing or other domain | `d=` and `From:` domains are output as hashes and must match the same registry entry | R `t6_t27_both_domains_must_match_the_same_entry`; E `t06_t27_unpinned_domains_rejected`; C `test_t6_t27_d_tag_inside_another_tag_rejected`, `test_t6_d_value_truncated_rejected`, `test_dkim_signature_must_be_last_line` | tested |
| T7 | Same email reused across deals | Global nullifier (hash of the DKIM signature) consumed on use | V `t7_nullifiers_are_global_and_single_use`; E `t07_same_alert_cannot_release_two_deals`, `real_testbank_proof_releases_deal`; EP replay op | tested |
| T8 | Email dated before the deal | Signed Date parsed in-circuit; `timestamp >= created_at` | E `t08_alert_dated_before_deal_rejected`; C `test_parse_date_*` | tested |
| T9 | Wrong or partial amount | Exact kobo match against the deal's unique amount | E `t09_wrong_or_partial_amount_rejected`; V `t9_rejects_a_proof_with_an_edited_amount`; C `test_parse_naira_rejects_*` | tested |
| T10 | Payment to a different account | Credited account digits must match the deal's recipient | E `t10_credit_to_other_account_rejected` | tested |
| T11 | Front-running a proof | Payee is fixed when the deal opens; `release_with_proof` has no payee argument | E `t11_release_pays_stored_payer_whoever_submits` | tested |
| T12 | Bank DKIM key rotation | Validity windows per key in the registry | R `t12_key_rotation_uses_validity_windows`; E `t12_key_outside_validity_window_rejected` | tested |
| T13 | Malicious registry admin | Timelocked additions, admin-only, immediate revoke, events, and a 2-of-3 multisig admin (D-029) | R `t13_key_additions_wait_for_the_timelock`, `t13_only_the_admin_can_propose_or_revoke`, `t13_revocation_is_immediate`; V `timelock_blocks_early_activation`; on-chain: `pnpm --filter @nofakealert/scripts multisig demo` (one signature refused, two accepted, [tx a1a02eb3](https://stellar.expert/explorer/testnet/tx/a1a02eb3bec653a1f5a01402b594c2f9594fccb7d189f62c995c3182cf0e0d58)) | tested (on testnet the three signer keys are held by one person; MAINNET) |
| T14 | Locker stalls after payment | Debit proof → `PaidClaimed` → default release after W | E `t14_locker_stalls_after_debit_claim_classic_default`, `t14_t25_teller_mode_default_needs_live_teller` | tested |
| T15 | Debited but not credited, or reversal | Bonded flag, arbiter, session-ID hash output by the debit proof and checked by the arbiter | E `t15_t25_teller_auto_flag_takes_bond_from_reserve`, `t15_classic_flag_bond_comes_from_locker_wallet`, `t15_arbiter_rules_for_locker_on_reversal`, `dispute_end_to_end_with_real_arbitration`; P `rejects a debit alert whose session ID was edited (the arbiter's trace)`; W `T15/T17/T25: debit proof, Teller auto-flags, payer matches the bond, reveals the session ID, arbiter rules for the payer` | tested |
| T16 | Griefing flags | Loser's bond slashed to the winner; `disputes_lost` on reputation | E `t16_griefing_flag_loses_bond_and_reputation` | tested |
| T17 | Payer doesn't answer a dispute | Default ruling to the locker after the evidence window | A `t17_payer_silent_defaults_to_locker`, `t17_no_default_once_bond_matched`; E `t17_unanswered_dispute_defaults_to_locker_without_fee`, `t17_default_ruling_with_real_arbitration` | tested |
| T18 | Arbiter misses the deadline | Anyone can reassign to a different arbiter | A `t18_missed_deadline_reassigns_to_someone_else` | tested |
| T19 | Stolen-account payment | The sender name in the signed alert is checked against the payer's KYC-verified name; a mismatch holds the trade for the merchant (never rejects) | T `holds (never rejects) a transfer from someone else's account, before spending a proof`, `releases when the alert's sender is the buyer's verified name`; bank-templates `flags a different account holder, without false matches on one shared token`; API `stores a normalised name once per address and never overwrites it` | tested (KYC provider is a labelled MOCK in the demo; Didit path refuses honestly) |
| T20 | Inbox data leak | Local proving (browser Web Worker or Teller); only hashes and deal-public values are public outputs | P `proves exactly the facts in the signed alert`; W `T20: proves a genuine alert in the browser, no request carries the email, and nfa_verifier accepts the proof` | tested (proofs are zero-knowledge UltraHonk since release v3, D-028; before that they were non-hiding, D-001. The upstream ZK verifier code is unaudited) |
| T21 | Prompt injection against Teller | The money path is a fixed pipeline with no LLM; email text is only parsed by templates and proven | T `T21: instructions inside an email change nothing; only the amount-matched deal is released` | tested (the Teller chat LLM isn't built yet; when it is, it gets no keys) |
| T22 | Relayer abuse | Contract and function allowlist (no token transfers, no admin calls), smart-wallet deploys only of the audited account WASM, per-IP / per-account / per-deal rate limits, 2 XLM fee cap | API `relayer allowlist (T22)` (4 tests); API `rate limiter` | tested |
| T23 | Withdrawing liquidity locked in deals | Only unlocked liquidity is withdrawable | E `t23_cannot_withdraw_locked_liquidity`; EP invariants | tested |
| T24 | Reentrancy or double finalisation | State written before transfers; terminal states are final | E `t24_no_double_finalisation`, `no_release_after_refund`; EP `escrow_state_machine_invariants` | tested |
| T25 | Debit proven, merchant asleep, transfer reverses later | Teller auto-flags; the default timer only counts if Teller was provably live | E `t14_t25_teller_mode_default_needs_live_teller`, `t15_t25_teller_auto_flag_takes_bond_from_reserve`; T `flags a PaidClaimed deal once auto_flag_after has passed with no credit`, `never flags a deal whose credit Teller has already matched or released`; W `T15/T17/T25: …` | tested |
| T26 | Bank cuts the narration short or drops it | Unique amount is the match; reference 0 is accepted, a wrong one rejected (D-005) | E `wrong_reference_rejected_but_missing_reference_accepted`, `deal_gets_unique_whole_naira_amount_and_reference` | tested |
| T27 | Alert signed by a shared email-service domain | Only a bank-owned `d=` is registered; the prover picks only the bank's signature and refuses shared-provider-only mail | E `t06_t27_unpinned_domains_rejected`; R `t6_t27_both_domains_must_match_the_same_entry`; C `test_t6_t27_d_tag_inside_another_tag_rejected`; P `with both a bank and an amazonses.com signature, picks the bank's and the proof still works`, `with only a shared-provider signature, refuses to build inputs at all` | tested |
| T28 | Merchant goes offline to stall a paid buyer | No default win without live Teller; escalation to an arbiter after 24h; mode is fixed per deal | E `t28_offline_merchant_buyer_escalates_after_24h`, `t28_switching_teller_off_does_not_change_open_deals` | tested |
| T29 | Honest transfer delayed and auto-flagged | Late credit proof releases, refunds the payer's bond, returns the locker's bond | E `t29_t37_late_credit_resolves_dispute_and_returns_bonds` | tested |
| T30 | Self-transfer between the buyer's own accounts | Credit proof must bind the recipient's salted `To:` hash (or signed account digits) | E `t30_self_transfer_credit_to_other_address_rejected`, `t30_recipient_without_alert_email_cannot_use_to_address_proofs`; P `T30: rejects an alert re-addressed to someone else`; TB `breaks when the recipient is changed (T30)` | tested |
| T31 | Payer proves a debit to the wrong recipient | The debit circuit outputs the recipient's last 4; `claim_paid` must match the deal's recipient, else refused | E `t31_debit_to_other_recipient_rejected`; P `T31: rejects a debit alert whose recipient account was edited to match the deal` | tested |
| T32 | Teller's machine or key compromised | `teller_signer` can only heartbeat and flag | E `t32_teller_key_cannot_release_or_withdraw` | tested |
| T33 | Fake heartbeats | Heartbeat needs the ad's `teller_signer` auth | E `t33_heartbeat_requires_teller_signer` | tested |
| T34 | Sell deal: credit proof to the wrong person | Recipient stored per deal from whoever receives the naira | E `t34_sell_deal_binds_the_users_account_not_the_ads` | tested |
| T35 | Merchant turns a sure default loss into arbitration | `escalate_to_arbiter` and `flag_not_received` require `default_ok == false` | E `t35_escalation_refused_when_default_available` | tested |
| T36 | Two open deals with the same unique amount | `OpenAmount` index; contract-chosen offset; `NoFreeAmount` after 16 collisions | E `t36_open_deals_never_share_an_amount`, `t36_no_free_amount_after_collisions` | tested |
| T37 | Late credit leaves bonds or the arbiter queue dangling | Locker's bond back to the reserve; `close_dispute(LateCredit)` | E `t29_t37_late_credit_resolves_dispute_and_returns_bonds`, `t37_late_credit_clears_real_arbitration_queue`; A `late_credit_closes_without_ruling` | tested |
