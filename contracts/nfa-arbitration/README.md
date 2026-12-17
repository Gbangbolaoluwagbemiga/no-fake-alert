# nfa-arbitration

Bonded disputes for nfa-escrow.

Testnet: `CC47L66BQTYDMFKE66PLWHRPYMRRQ3DAQLYAB3UG6R6LPP37MWBTPPIG`.

1. **Opening:**
   - `open_dispute` is called only by the escrow when the locker flags "not received" (with a bond);
   - or on escalation (no bonds).
2. **Matching the bond:** the payer calls the escrow's `match_bond`, which calls `bond_matched` here.
   - Then an arbiter is assigned at random (PRNG) from the active set, excluding the parties.
   - If the payer doesn't match in time, anyone may call `default_ruling` and the locker wins (T17).
3. **Evidence:** `submit_evidence(deal_id, by, uri_hash)`. The evidence stays off-chain; only its hash goes on-chain.
   - The payer's evidence may reveal the debit's session ID. The arbiter checks it against the `session_id_hash` the debit proof put on-chain (T15).
4. **Ruling:** `rule(deal_id, winner)` comes from the assigned arbiter only, who calls `escrow.apply_ruling`.
   - The loser's bond pays the winner, minus the arbiter's fee.
   - A missed deadline lets anyone `reassign` (T18).
5. **Closing early:** `close_dispute(LateCredit)` comes from the escrow only, when a late credit proof arrives. There's no arbiter fee (T37).

`add_arbiter` / `remove_arbiter` / `transfer_admin` are admin-only, and the transfer needs both admins to sign.
