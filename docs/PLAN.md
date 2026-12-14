# No Fake Alert: full build plan

> **Superseded:** the build spec is `Hacks/Stellar/no-fake-alert/CLAUDE.md`. Where they differ, CLAUDE.md wins. **NFA is final (2026-12-10); no fallback product.**


**Status:** Planned 2026-12-10 for Stellar Hacks: Full Orbit (DoraHacks, SDF).
**Hackathon window:** build Dec 14 17:00 → Dec 29 21:00 (UTC+1).
**Rule that matters:** only work done during the hackathon is scored. Nothing in this file is code; no repo, no commits before Dec 14 17:00.
**Scoring:** Working product 30 · Innovation 25 · Market fit 25 · Code quality 20. Ties go to Working product. Anything judges can't confirm counts as not done.

---

## 1. One line

**No Fake Alert releases USDC only when a zero-knowledge proof of the bank's own signed alert email checks out on Stellar.** No screenshots, no spoofed SMS, no "I don't see it yet", and nobody shares a bank login.

**Pitch:** "Fake alerts end here."

## 2. The design, fixed

The naive version is broken: the seller (who holds the USDC) has no reason to prove they got paid, and a buyer's debit alert alone doesn't prove the seller received anything ("debited but not credited" happens all the time in Nigeria).

The fix uses **both** proofs, each doing a different job, plus a bonded dispute for the rare failure case.

| Path | Who proves | What it proves | Effect |
|---|---|---|---|
| **Auto-release (happy path)** | The USDC locker (merchant), done automatically by their **Teller agent** | "My bank emailed me a credit of exactly ₦X with reference R, after the deal was opened" | USDC releases to the payer **instantly** |
| **Payer protection** | The naira payer (buyer) | "My bank emailed me a debit of exactly ₦X with reference R, to an account ending in the locker's last 4" | The deal flips to **PAID_CLAIMED**: if the locker does nothing within window W, the USDC goes to the payer by default |
| **Not received** | The locker, posting a bond | Flags within W | The deal goes to **dispute**; the loser's bond is slashed |

**Why the incentives now work:**
- The merchant *wants* to prove receipt: the Teller agent does it for them, so trades settle 24/7 in seconds with no manual checking. Manual checking under pressure is exactly what fake-alert scammers exploit.
- A stalling merchant loses by default once the buyer has a debit proof.
- A buyer whose transfer failed can't take the USDC: the merchant flags it, and the debit proof's NIBSS session ID lets an arbiter trace the transfer.
- Flagging costs a bond, so merchants can't grief honest buyers.

**The engine doesn't care about roles.** "Locker" (holds USDC) and "payer" (sends naira) work in both directions:
- **Buy USDC:** the merchant locks USDC and the user pays naira.
- **Sell USDC:** the user locks USDC and the merchant pays naira.

### Why the SMS problem mostly goes away
Only the **merchant** needs email alerts for auto-release, and merchants are pros who will switch them on once. Buyers without email still trade safely: they rely on the merchant's auto-release, and on dispute if needed. The buyer's debit proof is extra protection, not a requirement.

## 3. Everything we need to build

### 3.1 Circuits (Noir, using zkemail.nr)
- [ ] **DKIM verification:** RSA-2048 signature over the canonical headers (zkemail.nr).
- [ ] **Header-first extraction.** If a bank puts the amount and type in the Subject (check this per bank during the spike), prove headers only. That's far cheaper.
- [ ] **Body extraction when needed:** body-hash check with **partial SHA-256** (hash the bank's long HTML preamble outside the circuit, prove only the tail) and regex extraction of the amount, reference/narration, masked account and session ID.
- [ ] **Two templates per bank:** `credit_alert`, `debit_alert`.
- [ ] **Public outputs:**
  - `bank_key_hash`: Poseidon of the DKIM public key, plus selector and domain
  - `nullifier`: Poseidon of the DKIM signature, used once only
  - `deal_ref_hash`
  - `amount_kobo`
  - `email_timestamp`: the signed `Date:` header
  - `account_last4_hash`
  - `session_id_hash`: debit only, for dispute tracing
  - `sender_name_hash`: credit only, phase 2 name match
- [ ] **Hardening inside the circuit** (these are real zk-email attack classes):
  - Reject the DKIM `l=` body-length tag, or ignore anything past the signed length, so appended unsigned text can't inject a fake amount.
  - Reject duplicate `From:`/`Subject:` headers (header injection).
  - Pin the `From:` domain **and** the DKIM `d=` domain to the bank's alerts domain, not its marketing domain.
  - Parse the amount strictly: "NGN 50,000.00" → 5000000 kobo, with no locale tricks.
- [ ] **Circuit tests** (`nargo test`): valid fixtures, an edited digit, a wrong key, an appended body, duplicate headers, a stale date.

### 3.2 Soroban contracts (Rust, soroban-sdk 30)
- [ ] **`nfa_escrow`**, the deal state machine:
  - `OPEN → FUNDED → (PAID_CLAIMED) → RELEASED | DISPUTED → RESOLVED | EXPIRED → REFUNDED`
  - Deal fields: locker, payer, asset (USDC or EURC), amount, `naira_amount_kobo`, `deal_ref` (random, unique), locker's bank ID, `account_last4_hash`, `created_at`, window W, bond size.
  - **The release destination is fixed when the deal is created,** so copying someone's proof gains nothing (front-running is a non-issue).
  - Checks: proof valid, nullifier unused, bank key in the registry, `deal_ref_hash` matches, amount equal, `email_timestamp` ≥ `created_at`, last4 matches.
  - **Partial payment:** an amount below the deal moves nothing on-chain. Teller tells the payer exactly how much is still owed.
  - **Expiry:** if the payer never pays, the locker reclaims.
- [ ] **`dkim_registry`:**
  - Bank ID → allowed `(domain, selector, key_hash)`, with valid-from and valid-until dates so key rotation keeps working.
  - Changes go through a **48h timelock** and emit events. There's a public changelog page, and the admin is a multisig.
  - Honest limit: banks don't publish DNSSEC, so this is a trusted, transparent registry. The README says so.
- [ ] **`verifier_adapter`:** wraps Stellar's official Noir verifier.
  - Fallback if on-chain cost is too high: circom zk-email + Groth16 using the P25 BN254 host functions.
  - The rest of the system talks only to the adapter, so we can swap verifiers.
- [ ] **`arbitration`:**
  - Bonded flag, an evidence window, and an arbiter panel (start with 1-of-N whitelisted arbiters and design for N).
  - The ruling slashes the loser's bond: part to the winner, part to the arbiter.
- [ ] **`reputation`:**
  - Per-merchant counts: proof-verified trades, disputes, disputes lost, median release time.
  - It's **unfakeable volume**, because every count needs a bank-signed proof, not a self-report.
- [ ] **Contract tests:**
  - A unit test for every threat-model row (section 5).
  - Property tests for the state machine: funds are conserved, no double release, no release after refund.
  - Budget tests that measure the verifier's CPU and memory instructions.
- [ ] **Reproducible build, published to Stellar Registry** with a verified-source badge.

### 3.3 Provers
- [ ] **In the browser** (noir_js + bb.js in a Web Worker), for buyers.
  - The user drops in a `.eml` file, or the Gmail "Show original" text.
  - **The email never leaves the device.**
  - A progress bar shows the estimated proving time.
- [ ] **Native**, for Teller (bb CLI). It's faster, and runs on the merchant's own machine.
- [ ] **Benchmarks published in the README:** proof time in the browser and natively, and on-chain verification cost.

### 3.4 Teller: the merchant agent
This is the agent, and it's core rather than decoration. It removes the human bottleneck that scammers exploit.
- [ ] **Watches the merchant's bank alerts**, with options in order of privacy:
  1. A dedicated mailbox that only receives bank alerts, via a forwarding rule. Check per bank that DKIM survives forwarding.
  2. IMAP with an app password, filtered to the bank's sender.
  3. Gmail API, read-only, with a strict query.
  - It runs **locally** (Docker or CLI). The email never touches our servers.
- [ ] **Matches** each alert to open deals by reference and amount, proves natively, and submits the release with sponsored fees.
- [ ] **Handles anomalies:**
  - Partial payment, late payment, a missing reference, or a duplicate reference: it messages the payer what to fix.
  - A suspicious pattern, such as a name mismatch (phase 2): it holds the trade for the merchant to review.
- [ ] **Chats on Telegram or WhatsApp:**
  - Merchant: "today's trades?", "pause ads", "approve held trade #12".
  - Buyer: "has my payment landed?"
- [ ] **Hard rule: the AI never decides money.** Releases happen only on a valid proof. The language model only explains, chats and summarises. The README states this boundary.

### 3.5 The app (Next.js)
- [ ] **Onboarding:** passkey smart account (Smart Account Kit) with sponsored fees, so new users need no XLM and no seed phrase. Varial and MetaMask (Stellar) are optional for crypto natives.
- [ ] **Marketplace:** merchant ads with rate, min/max, bank, average release time and verified-trade count. Filter by bank and amount.
- [ ] **Deal page:**
  - Shows the bank details, the exact amount and the **reference to paste into the transfer narration**, with a copy button.
  - Countdown timers, a live status bar, and an "I've paid" step with an optional debit-proof upload.
- [ ] **Merchant dashboard:** Teller status, open deals, earnings, disputes, ad management.
- [ ] **Dispute centre:** evidence upload, the timeline, and the NIBSS session ID shown to the arbiter.
- [ ] **Arbiter view:** queue, evidence, ruling.
- [ ] **Proof explorer:** for any deal, it shows what was proven (bank, amount, time, a green check), what was *not* revealed, and the transaction hash. Great on screen for judges.
- [ ] **Registry page:** the supported banks, their keys, and the timelocked change history.
- [ ] **Bank support matrix page:** which banks work, header-only or body, credit and/or debit, and email alerts required.

### 3.6 Backend and infrastructure
- [ ] **Indexer:** Stellar RPC `getEvents` → Postgres, covering deals, reputation and the registry log.
- [ ] **Ads service** (off-chain order book) plus notifications.
- [ ] **Fee sponsorship relayer** (OpenZeppelin Relayer or equivalent), rate-limited per account.
- [ ] **Test bank:** a tiny local mail generator with its own DKIM key, registered on testnet as `TESTBANK`.
  - **This is how judges run the full flow** without a Nigerian bank account.
  - It generates real signed credit and debit alerts for any deal.

### 3.7 Developer surface (scores Code quality: "would another dev build on it?")
- [ ] **`@nofakealert/sdk` (TypeScript):** create, fund, prove, release, dispute and query deals.
- [ ] **A Rust interface crate** so other Soroban contracts can call `verify_naira_payment(...)`. That's "proof of naira payment" as a reusable building block. SecureFlow could use it to accept naira milestone payments.
- [ ] **`nfa-mcp`, an MCP server:**
  - Tools: `list_ads`, `open_deal`, `deal_status`, `submit_proof`, `raise_dispute`, `merchant_summary`.
  - Lets merchants run their desk from Claude or any MCP client, and lets AI agents settle naira trades.
  - It's cheap once the SDK exists. It's a bonus, not the pitch.
- [ ] **AGENTS.md** so AI coding agents (and the judges' tools) can build and run the project.

### 3.8 Phase 2 (only after everything above is green)
- [ ] **Third-party payment check:** the credit proof's `sender_name_hash` must match the payer's verified name. This blocks payments from stolen accounts, which banks later recall. Uses an optional Didit verification, reusing the pattern from SecureFlow.
- [ ] **More banks** in the matrix.
- [ ] **EURC and USDT0** as locked assets.
- [ ] **Merchant staking:** a larger bond buys higher limits and a higher ranking.

## 4. Do we need an agent or MCP?

- **Agent: yes, and it's core.** Without Teller, the merchant has to prove manually and the design's incentives get weaker. With it, settlement is instant, 24/7 and hands-off. That's a feature merchants will actually pay for (market fit), and it fits the "agent tooling" theme without being the crowded "agent wallet" or "agent marketplace" prompt.
- **MCP: yes, as a bonus.** It's 1–2 days once the SDK exists. It helps Code quality and fits the 2026 agents headline, but it doesn't win on its own. Build it after the core works.
- **No AI in the money path.** Judges distrust AI deciding payouts, and this design never lets it.

## 5. Threat model (each row gets a test)

| Attack | What stops it |
|---|---|
| Photoshopped screenshot | Screenshots aren't accepted at all |
| Spoofed "GTBank" SMS | SMS isn't accepted; only DKIM-signed email is |
| Real email with one digit edited | The DKIM signature breaks and the proof fails |
| Unsigned text appended to a real email (DKIM `l=`) | The circuit rejects `l=`, or ignores anything past the signed length |
| Duplicate Subject/From headers | Rejected in the circuit |
| Email from the bank's marketing domain | `d=` and `From:` are pinned to the alerts domain in the registry |
| Reusing the same email for two deals | The nullifier is recorded on-chain |
| An old email from before the deal | `email_timestamp` ≥ `created_at` |
| Paying the wrong amount or part of it | Exact kobo match; partial payments move nothing |
| Paying a different account | `account_last4_hash` must match the locker's |
| Someone copies the proof (front-running) | The release destination is fixed when the deal is created |
| The bank rotates its DKIM key | The registry keeps validity windows for each key |
| A malicious or compromised registry admin | Multisig, a 48h timelock, events and a public changelog |
| The locker stalls after being paid | A payer debit proof flips the default to the payer after W |
| Debited but not credited, or a reversed transfer | The locker flags with a bond, and the arbiter traces the NIBSS session ID |
| The locker griefs with false flags | The bond is slashed and reputation drops |
| Payment from a stolen bank account (later recalled) | Phase 2 name match; meanwhile merchant limits and reputation |
| Leaking the inbox | Proving happens locally; public outputs are hashes, plus the amount, which is already public in the deal |
| Teller gets prompt-injected | The language model has no signing power; releases need a valid proof |
| Fee relayer abuse | Rate limits per account and a cap per deal |

**Stated limits** (the judges reward honesty):
- The registry is trusted, though transparent.
- Auto-release requires email alerts.
- Bank email formats change, so templates need upkeep.
- Disputes still need a human.
- It's testnet only.

## 6. Order of work, with go/no-go gates

0. **Before Dec 14 (no code):**
   - The DKIM "Show original" check on real GTBank and Opay alerts, credit and debit.
   - Note whether the amount and reference are in the Subject or the body.
   - Note whether the alerts carry a reference or narration and a session ID.
   - Read the Resources tab for the Noir verifier version.
1. **Gate 1, the spike:** one real bank alert → Noir proof → verified on testnet through the adapter, with the cost measured.
   - **If it fails:** escalate within NFA (RISC Zero, then Groth16). NFA is final; see CLAUDE.md, Gate 1.
2. **Core contracts:** the escrow state machine, registry and adapter, with tests and the TESTBANK fixtures.
3. **Provers:** browser and native, with benchmarks.
4. **App happy path:** passkey → ad → deal → pay → auto-release.
5. **Teller agent:** inbox watching → auto-prove → release → Telegram alerts.
6. **Payer protection and disputes:** debit proof, window W, bonded flag, arbiter view.
7. **Reputation, proof explorer, registry and bank matrix pages.**
8. **SDK, Rust interface crate, MCP, AGENTS.md.**
9. **Hardening:** a test for every threat-model row, property tests, CI, the Stellar Registry badge.
10. **Market evidence:**
    - Put the testnet build in front of 3–5 real Lagos P2P merchants from the community (ambassador network, meetup attendees).
    - Record honest feedback quotes for the README.
    - Make no traction claims beyond what's true.
11. **Submission:** README, demo video, contract IDs and transaction hashes, real-bank evidence.
12. **Phase 2 extras,** only if everything above is green.

## 7. Demo script (about 3 minutes)

1. **Hook (15s):** "Since the big exchanges left naira P2P, fake alerts are everywhere. This is one." Show a convincing fake screenshot.
2. **The buyer opens a deal** with a passkey: no seed phrase, no XLM. They copy the reference into the bank narration and pay.
3. **The fake fails:**
   - The screenshot can't even be submitted.
   - A real email with one digit edited: the proof fails, on screen.
4. **The real alert lands in the merchant's inbox.** Teller pings on Telegram ("₦50,000 from deal NFA-7F3K matched, proving…"), and the USDC is released in seconds. No human touched it.
5. **Proof explorer:** what was proven, what stayed private, the transaction hash.
6. **The failure case:** the buyer has a debit proof but the transfer reversed. The merchant flags with a bond, and the arbiter sees the session ID and rules.
7. **For developers:** one Rust call, `verify_naira_payment`, the MCP server running in Claude, and the verified-source badge.
8. **Close:** "Every naira payment, provable. Fake alerts end here."

## 8. README structure (judges clone and run it)

- What it is, who it's for, and the problem in 3 lines
- **How to run:** `docker compose up` brings up the app, TESTBANK, a local Teller, and a link to the testnet contracts. No secrets in the repo.
- Contract IDs and transaction hashes, including **one real-bank proof** (the raw email is never committed)
- Architecture diagram, plus the both-proofs design and why
- Threat model table, plus the test that covers each row
- Benchmarks
- Bank support matrix
- What's finished, what's mocked, the stated limits
- SDK, Rust crate and MCP usage

## 9. Privacy rules for the build itself

- Never commit a real bank email, the account number, the session ID or any `.env`.
- Real-bank evidence = transaction hashes only.
- Test fixtures come from TESTBANK only.
- Push only as Gbangbolaoluwagbemiga, with the repo-local git identity set (the global identity on this Mac is a different account). No AI co-author trailers.
