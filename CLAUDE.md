# CLAUDE.md: No Fake Alert

You are building **No Fake Alert (NFA)** for **Stellar Hacks: Full Orbit** (DoraHacks, run by the Stellar Development Foundation). This file is the source of truth for the build. `docs/PLAN.md` is the earlier product plan it came from: read it for background, but **wherever the two differ, this file wins.**

> **DECISION (2026-12-10, owner): No Fake Alert is FINAL.** There is no fallback product and no pivot. Every technical obstacle gets solved inside NFA (see Gate 1's escalation ladder). Don't propose building something else.

The owner is Gbangbola Oluwagbemiga Philip, founder of SecureFlow, winner of the Scaffold Stellar Hackathon 2025. They want to **win**, not to ship another average hackathon project. When the build is done, a separate Claude session will review and grade everything in this folder against the judging criteria. Build so that review finds real, working, tested, honest work.

---

## 0. Read this first: hard rules

### 0.1 Hackathon timing
- The build window is **2026-12-14 17:00 → 2026-12-29 21:00, UTC+1 (Lagos time).** Only work done during the hackathon is scored.
- **At the start of every session, run `date`.** If it's before 2026-12-14 17:00 UTC+1:
  - **Allowed:** installing the toolchain, reading docs and the DoraHacks Resources tab, research notes in `docs/research/`, and helping the owner with the Gate 0 bank-email check (section 6).
  - **Not allowed:** no source code, no `git init`, no commits, no repo on GitHub.
- The first commit happens at or after 17:00 on Dec 14. That commit can include this CLAUDE.md and `docs/`.
- The submission deadline is **2026-12-29 21:00 UTC+1.** Aim to be feature-frozen by **Dec 26** and spend the rest on hardening, README, demo and submission.

### 0.2 Keys and secrets (the owner has lost funds before; treat this as absolute)
- **Never** run `stellar keys show`, never print or log a secret key, seed phrase, `.env` value or API token, and never paste one into a file that could be committed.
- Create a **new, dedicated testnet identity** for deployments: `stellar keys generate nfa-deployer --network testnet --fund`. Refer to it only by its alias.
- Don't touch any other identity in `stellar keys ls`. Those belong to other projects.
- `.env` files are gitignored. Commit only `.env.example` files with placeholder values.
- Before every commit, check the staged diff for secrets: `git diff --cached`, plus a grep for `S[A-Z2-7]{55}`, `sk-`, `PRIVATE`, `SECRET` and `.eml`.

### 0.3 Git identity and authorship
- The **global** git identity on this Mac belongs to a different account ("codemagician"). **Never commit with it.**
- After `git init`, set a repo-local identity copied from the SecureFlow repo:
  ```sh
  git config user.name "$(git -C ../Secureflow/SecureFlow-scaffold config --local user.name)"
  git config user.email "$(git -C ../Secureflow/SecureFlow-scaffold config --local user.email)"
  ```
  Then verify it with `git config user.name`. Don't echo the email anywhere public.
- **Never** add `Co-Authored-By`, "Generated with Claude" or any AI attribution to commits, PRs, READMEs or code comments.
- Pushes must come from the GitHub account **Gbangbolaoluwagbemiga**, through `gh auth git-credential`. Check `gh auth status` first.
- **Ask the owner** before creating the GitHub repo (name and org) and before the first push. Suggested name: `no-fake-alert`, under either the owner's personal account or the `Secureflow-protocol` org. Their choice.
- Commit often, with clear conventional messages (`feat(escrow): …`, `test(circuits): …`). Judges and the grader will read the history.

### 0.4 Privacy
- **Never commit a real bank email** (`.eml` or pasted "Show original" text), a real account number, a NIBSS session ID or a real name.
  - Real emails live outside the repo, e.g. `~/nfa-private/`.
  - `.gitignore` must contain `*.eml` with an exception only for `fixtures/testbank/**`.
- Real-bank evidence in the repo = **transaction hashes and public proof outputs only.**
- The owner's email address and phone number are private. Never put them in code, docs or requests to outside services.

### 0.5 Honesty
- **No traction claims beyond the truth.** It's testnet. Feedback from merchants is quoted only if it really happened and the owner confirms it.
- The README must say exactly what's real, what's mocked and what's not done. The judges explicitly reward this ("anything the judges can't confirm counts as not done").
- Keep `PROGRESS.md` honest: never mark something done unless it runs and has a test.

### 0.6 Boundaries
- This is a **new, standalone project.** Don't edit anything outside this folder.
- You **may read** `../Secureflow/SecureFlow-scaffold` for patterns (Soroban escrow, the Didit verifier pattern in `verification.rs`, frontend wallet wiring). Don't copy code wholesale: only work done during the hackathon is scored, so write it fresh.

---

## 1. What we're building

**One line:** No Fake Alert releases USDC only when a zero-knowledge proof of the bank's own signed alert email checks out on Stellar. No screenshots, no spoofed SMS, no "I don't see it yet", and nobody shares a bank login.

**The problem:** since the big exchanges left naira P2P, the "fake alert" scam is everywhere in Nigeria: a Photoshopped transfer screenshot or a spoofed bank SMS. P2P merchants check payments by hand, under pressure, and get scammed.

**The key fact:** Nigerian banks' alert emails are signed by the bank's mail server with **DKIM**. Editing one character breaks the signature. A ZK circuit can prove "this email was signed by GTBank's key and says credit ₦50,000.00 with reference NFA-7F3K2Q" while revealing nothing else from the inbox. Stellar now has verifiers for Noir proofs (2026 mixtape), so a Soroban contract can check that proof and release funds.

**Pitch:** "Fake alerts end here."

### 1.1 The both-proofs design (non-negotiable; this fixes the naive design's flaw)

Using only the seller's credit alert fails, because the seller has no reason to prove anything. Using only the buyer's debit alert fails, because "debited but not credited" is common in Nigeria. So we use both, plus a bonded dispute:

| Path | Prover | Statement | Effect |
|---|---|---|---|
| **Auto-release** | The USDC **locker** (usually the merchant), done automatically by the **Teller** agent | Credit alert: exactly ₦X, reference R, to an account ending in L4, dated after the deal was created | USDC releases to the payer **immediately** |
| **Payer protection** | The naira **payer** | Debit alert: exactly ₦X, reference R, to an account ending in L4, dated after the deal was created | Deal → `PaidClaimed`. If the locker does nothing within window W (default 2h), anyone can finalise and the USDC goes to the payer |
| **Not received** | The locker | Flags within W and posts a bond | Deal → `Disputed`. The payer must match the bond within the evidence window or lose by default. An arbiter rules, and the loser's bond is slashed |

**Roles, not sides.** The contract only knows the **locker** (who holds the USDC) and the **payer** (who sends naira).
- **Both directions are in scope.** Buy USDC (user pays naira for the merchant's USDC, where fake alerts happen) is built **first**. Sell USDC (user locks USDC, merchant pays naira) follows on the same role-agnostic engine.

**Merchant liquidity:** merchants deposit USDC into an **ad** ahead of time, so a buyer can open a deal while the merchant is offline. Taking an ad locks a slice of that liquidity into a new deal.

**Only the merchant needs email alerts** for auto-release. Buyers can trade without email; the debit proof is extra protection.

### 1.1a Design refinements (from review on 2026-12-10; all required)

**Unique amounts are the primary match.**
- Each open deal gets a unique naira amount: the base amount plus a small offset (e.g. ₦50,013 instead of ₦50,000).
- **The contract picks the offset** in `take_ad`:
  - a random offset in **₦1–₦999** (100–99,900 kobo) from `env.prng()`, retrying up to 16 times until `(merchant, naira_kobo)` isn't used by another open deal;
  - if all 16 attempts collide, it fails with a typed error (`NoFreeAmount`);
  - the final `naira_kobo` is stored on the deal and is what the UI tells the payer to send.
- The offset goes to whoever receives the naira. It's disclosed in the UI, and the USDC amount doesn't change.
- The contract enforces **one open deal per (merchant, amount)** at a time, through an `OpenAmount(merchant, naira_kobo) → deal_id` index that's cleared on every terminal state.
- Bank narrations are often cut short or dropped, so the **reference is only a secondary check**: it's verified when the template exposes it, and never required.
- Unique amounts also mean that, for banks whose signed Subject carries the amount and type, the proof can be **header-only**, which is far cheaper and faster.

**Recipient binding (CRITICAL; T30, T31).** Every proof must show **who was paid**. Otherwise a buyer opens a ₦50,013 deal, sends ₦50,013 between two of their own accounts at the same bank, proves that credit alert from their own inbox, and takes the merchant's USDC without paying. Unique amounts make that easier, because the attacker knows the exact amount to send.
- **The recipient is stored per deal, not per ad.** In buy deals the merchant receives naira; in sell deals the user does. So the deal stores the **naira recipient's** identifiers, set in `take_ad` from whoever receives the naira (copied from the ad for buy deals, supplied by the user for sell deals):
  - `naira_recipient_email_hash`, optional for sell-side users (if it's zero, the credit-proof path isn't available and the user releases manually);
  - `naira_recipient_last4`;
  - `naira_recipient_name_hash`;
  - `naira_recipient_bank_id`.
- **Credit proofs must bind the recipient's alert email.**
  - The circuit outputs `to_hash = Poseidon(normalised To: address, salt)`.
  - `release_with_proof` requires `to_hash == deal.naira_recipient_email_hash`.
  - The **salt** is a private random value the recipient keeps, so the on-chain hash can't be brute-forced back to an email address.
  - A forwarded mailbox keeps the original signed `To:` header, so forwarding still works. Verify that per bank.
- **Body proofs also check `account_last4`** against `deal.naira_recipient_last4`.
- **Debit proofs must show the recipient:** the debit template must expose the recipient's account last 4 digits or name, matched against `deal.naira_recipient_last4` or `deal.naira_recipient_name_hash`.
  - If a bank's debit alert shows neither, `claim_paid` isn't supported for that bank. That stops cheap nuisance claims, like a payer proving a ₦50,013 debit to a friend.
  - Name hashes use a per-deal salt that the app shares with the counterparty alongside the bank details they need to pay.
- **A bank template must bind the recipient through at least one of:** the signed `To:` address, or the account last 4 / name in the signed body. A template that can do neither isn't supported; list it in `docs/BANKS.md` with the reason. **Each template declares its binding method** (`ToAddress` or `BodyAccount`), and the circuit enforces exactly the checks for that method.

**Teller liveness and auto-flag** (fixes the "merchant asleep" exploit):
- Each ad has a `bond_reserve` the merchant deposits with it. "Not received" bonds are taken from it automatically.
- **Teller has its own scoped key**, registered on the ad (`teller_signer`). It can **only** call `heartbeat` and `flag_not_received` for that merchant's deals.
  - It **can't** call `release_manual`, withdraw liquidity, edit ads or change anything else.
  - Teller releases funds only through `release_with_proof`, which anyone can call, so it needs no special power.
  - So a stolen Teller key can at worst send heartbeats and raise flags, which are bonded and resolvable. It can never move funds.
- Teller sends a sponsored **heartbeat** every ~10 minutes, authorised by `teller_signer`, stored as `teller_last_seen` per merchant.
- If a deal is `PaidClaimed` and no matching credit arrives within `auto_flag_after` (~30 minutes), **Teller flags "not received" automatically**, paying the bond from the reserve.

**Protection modes.** Each deal records how the **locker** is protected:
- **`Teller` mode:** the locker is a merchant whose ad has a `teller_signer`.
- **`Classic` mode:**
  - always when the locker is a user (sell deals);
  - when a merchant opts out of Teller on an ad.

**Exact default rules (implement exactly this; don't approximate).** Let `default_ok` mean:
- `Teller` mode: `now ≥ paid_claimed_at + W` **and** `teller_last_seen ≥ paid_claimed_at + auto_flag_after`. In words: Teller was provably running after the moment it should have flagged, and it didn't.
- `Classic` mode: `now ≥ paid_claimed_at + W_classic` (configurable, default 4h). The locker is warned by push notification, Telegram and email when the claim is made, and can flag from the web app at any time before the window ends.

Then:
- `finalize_default(deal_id)` succeeds **only if** state == `PaidClaimed` **and** `default_ok` → pays the payer.
- `escalate_to_arbiter(deal_id)` succeeds **only if** state == `PaidClaimed` **and** `now ≥ paid_claimed_at + 24h` **and** `default_ok` is **false**. That only happens in `Teller` mode when Teller wasn't provably live. It opens a dispute with **no** bond from either side, and the arbiter rules.
- So a merchant can't turn a sure loss into an arbitration, can't stall by switching Teller off, and a buyer can't win by default against a sleeping merchant.

**Late credit resolves disputes automatically.** A valid credit proof for a `Disputed` deal:
1. releases to the payer;
2. refunds the payer's matched bond to the payer;
3. **returns the locker's bond to `bond_reserve`** (or to the locker in Classic mode), since a late payment isn't misconduct;
4. calls `nfa-arbitration.close_dispute(deal_id, LateCredit)`, so the arbiter queue is cleared and no arbiter fee is charged.

Teller will sometimes flag honest but delayed transfers; this undoes it.

**Third-party (stolen-account) payments**, a "should have":
- The credit circuit outputs `sender_name_hash`.
- A buyer may commit a name hash, but **only a KYC-verified name counts** (a one-time Didit verification; read the pattern in `../Secureflow/SecureFlow-scaffold`). A self-typed name proves nothing, because a scammer with a hacked account knows the victim's name.
- Normalise names before hashing: uppercase, sorted tokens, punctuation stripped.
- **A mismatch puts the deal on hold for the merchant to review; it never rejects outright,** because name formats vary.
- Even if only partly built, describe it in the README and threat model.
- **Judges won't have a Didit API key.** Ship a **clearly labelled mock KYC provider** ("MOCK: test only") for the TESTBANK flow, selected by env. The real Didit path sits behind `KYC_PROVIDER=didit`. The README says which one the demo uses.

**Framing:** a **building block plus a first app**. `verify_naira_payment()` lets any Stellar app accept a Nigerian bank transfer without trusting anyone; the P2P marketplace is the first app built on it.

### 1.2 Who it's for
1. **Nigerian P2P merchants** who trade naira↔USDC, especially with buyers they don't know. **Primary user.**
2. **Everyday Nigerians** buying or selling dollars safely, with passkey onboarding: no seed phrase, no XLM needed.
3. **Developers:** other Stellar apps (escrows, marketplaces, SecureFlow) that want to accept naira payments with proof, through our Rust crate and SDK.

---

## 2. Architecture

```
                 ┌──────────── merchant's machine ────────────┐
 bank alert ───▶ │ Teller agent: inbox watcher → matcher →     │
 (DKIM email)    │ native prover → submit (sponsored fees)     │──┐
                 │ → Telegram/WhatsApp notifier, LLM chat      │  │
                 └─────────────────────────────────────────────┘  │
                                                                  ▼
 buyer's browser: web app (Next.js) ── passkey smart account ── Stellar testnet
   └ in-browser prover (noir_js + bb.js, Web Worker)              │
                                                                  ├─ nfa_escrow  (ads, deals, state machine, reputation)
 API (indexer + ads + notifications) ◀── getEvents ───────────────├─ nfa_registry (bank DKIM keys, timelocked additions)
 Fee relayer (sponsored txs)                                      ├─ nfa_verifier (adapter → official Noir verifier)
 TESTBANK (local DKIM-signing mail generator for judges)          └─ nfa_arbitration (bonded disputes, arbiters)
 SDK (TS) · nfa-interface (Rust crate) · nfa-mcp (MCP server)
```

### 2.1 Repo layout (monorepo)
```
no-fake-alert/
  CLAUDE.md  AGENTS.md  README.md  PROGRESS.md  LICENSE (Apache-2.0)
  docker-compose.yml  .env.example  .gitignore  .github/workflows/ci.yml
  contracts/                 # cargo workspace
    nfa-escrow/  nfa-registry/  nfa-verifier/  nfa-arbitration/
    nfa-interface/           # Rust crate other contracts depend on
  circuits/                  # Noir
    lib/                     # shared: dkim, header parsing, amount parsing, pinning
    testbank_credit/  testbank_debit/
    gtbank_credit/  gtbank_debit/  opay_credit/ ...   # one package per verified template
  packages/
    bank-templates/          # one definition per bank: domain, selector(s), field locators, max lengths
    prover/                  # browser + node wrappers, input generation from .eml
    sdk/                     # @nofakealert/sdk
    checkout/                # "Pay with Naira" embeddable widget
    template-kit/            # `nfa template test` CLI
  apps/
    web/  teller/  api/  mcp/  testbank/  demo-consumer/
  fixtures/testbank/         # signed sample alerts from TESTBANK only
  scripts/                   # deploy, seed, register keys, e2e
  docs/
    PLAN.md  ARCHITECTURE.md  THREAT_MODEL.md  BANKS.md  BENCHMARKS.md
    VERSIONS.md  DECISIONS.md  EVIDENCE.md  SUBMISSION.md  DEMO.md  research/
```
Use pnpm workspaces for TypeScript and a cargo workspace for contracts. Don't change this layout without writing why in `docs/DECISIONS.md`.

---

## 3. Toolchain and versions

**Don't guess versions. Check them** against the DoraHacks **Resources** tab (ask the owner for a screenshot if you can't read it) and the official docs. Record every pinned version and its source URL in `docs/VERSIONS.md`.

| Tool | Requirement | Notes |
|---|---|---|
| Rust | stable, `wasm32v1-none` target | Currently installed: 1.93 |
| soroban-sdk | **30.x** (Protocol 30 "Bell") | Use the newest stable 30.x |
| stellar-cli | **≥ 30** | **The installed version is 25.2.0. Upgrade it first** (`brew upgrade stellar-cli` or `cargo install --locked stellar-cli`) |
| Noir (`nargo`) | Whatever version the Stellar Noir verifier supports | Install with `noirup`; **not installed yet** |
| Barretenberg (`bb`) | Matches the verifier's proof system (likely UltraHonk) | Install with `bbup`; **not installed yet** |
| zkemail.nr | Version compatible with the chosen nargo | DKIM/RSA/SHA building blocks |
| Stellar Noir verifier | Official one from the Resources tab | **This is the critical dependency. Find it first** |
| Node | v25 installed; use pnpm | |
| Smart Account Kit | Passkey smart accounts | From the Resources tab |
| OpenZeppelin Stellar Contracts | v0.8 | For access control, pausable, etc. Prefer audited code over hand-rolled |
| Fee sponsorship | OpenZeppelin Relayer, or what Resources recommends | |
| Wallets | Smart Account Kit (passkey) first; Stellar Wallets Kit for Varial and MetaMask (Stellar) | |
| Agent LLM | Claude API | Use the claude-api skill for current model IDs and SDK usage |
| Telegram | grammY (Node) | WhatsApp is optional, later |
| DB | Postgres (local in docker-compose) | |

**Fallback proof system:** if the official Noir verifier can't verify a DKIM-size proof within Soroban's per-transaction budget, switch to **RISC Zero**:
- A guest program in plain Rust checks DKIM with an existing Rust DKIM crate.
- The official Stellar RISC Zero verifier (shipped in 2026) checks it on-chain.

Proving gets slower, so in that case proofs are made **locally by Teller on the merchant's machine,** not in the buyer's browser. **Never send a real email to a remote proving service.**

The rest of the system talks only to `nfa_verifier`, so this swap doesn't touch the escrow. Record the decision and measurements in `docs/DECISIONS.md`.

---

## 4. Component specs

### 4.1 Circuits (`circuits/`)

**Shared library (`circuits/lib`):**
- DKIM RSA-2048 signature verification over the canonicalised signed headers (zkemail.nr).
- Body-hash binding when the fields are in the body: partial SHA-256, precomputing the long HTML prefix outside the circuit and proving only the tail.
- Header field extraction: Subject, From, To, Date.
- Amount parser: `"NGN 50,000.00"`, `"₦50,000.00"` and the bank's exact format → integer **kobo**. Strict: reject ambiguous formats.
- Reference extraction from the narration/description field.
- Masked-account extraction (e.g. `012****789` → last 4 digits).
- Session ID extraction (debit templates).
- **Hardening (required, each with a negative test):**
  1. Reject DKIM signatures that use the `l=` body-length tag, or ignore any bytes past the signed length.
  2. Reject duplicate `From:`, `Subject:` and `Date:` headers.
  3. **Two separate pinned domains.** Prove `d=` equals the registry's `dkim_domain_hash` **and** `From:` equals the registry's `from_domain_hash`. These may differ (e.g. `d=alerts.gtbank.com`, From `gtbank.com`).
     - **Only accept a `d=` owned by the bank:** the bank's domain, a subdomain, or a custom signing domain used only by that bank. Provider-hosted keys for the bank's own domain (e.g. SES "Easy DKIM" signing as `d=gtbank.com`) are fine.
     - **Signatures from a shared provider domain** (`amazonses.com`, `sendgrid.net`, `mailgun.org`, …) are **never accepted.** That key signs for every customer of the service, so it proves the service sent the email, not the bank. When an email has both kinds of signature, the circuit must use the bank-domain one.
  4. The Date header is parsed into a unix timestamp and output publicly.
  5. Credit vs debit is decided by a fixed template field, never by free text.
  6. The DKIM `h=` list must cover `from`, `subject` and `date` in every template, **plus `to` for templates whose binding method is `ToAddress`**. Reject otherwise. Also reject duplicate `To:` headers. `BodyAccount` templates must have the body hash bound, with the account field extracted from the signed body.
  7. Support RSA-1024 as well as RSA-2048 keys, since some banks still use 1024. Store the key size in the registry, and flag 1024-bit banks in `docs/BANKS.md` as weaker.
  8. The nullifier is a Poseidon hash of the **DKIM signature bytes**, not the Message-ID (which isn't always signed).

**Per-template packages** (`testbank_credit`, `testbank_debit`, then real banks once their emails are verified in Gate 0):
- **Private inputs:** the email headers (and body tail if needed), the DKIM signature, the RSA public key modulus.
- **Public outputs:**

  | Output | Meaning |
  |---|---|
  | `key_hash` | Hash of the RSA public key (matches the registry) |
  | `dkim_domain_hash` | The `d=` signing domain (must match the registry) |
  | `from_domain_hash` | The `From:` domain (must match the registry) |
  | `to_hash` | Poseidon(normalised `To:` address, salt). Credit: must equal `deal.naira_recipient_email_hash` (ToAddress templates) |
  | `recipient_last4` / `recipient_name_hash` | Debit only: who the payer sent to (must match the ad) |
  | `nullifier` | Hash of the DKIM signature, so each email can be used once |
  | `kind` | 0 = credit, 1 = debit |
  | `amount_kobo` | The amount |
  | `reference` | Packed into a field; the reference is public in the deal anyway |
  | `account_last4` | Masked-account digits |
  | `timestamp` | From the signed Date header |
  | `session_id_hash` | Debit only, otherwise 0 |
  | `sender_name_hash` | Credit only, otherwise 0; used for the KYC name match |

- Prefer **header-only** proofs whenever the bank puts the needed fields in signed headers. It's much cheaper. Document the per-bank choice in `docs/BANKS.md`.

**Tests (`nargo test`, plus prover-level tests):** a valid fixture passes, plus a failing case for each of these:
- one digit edited;
- the wrong key;
- appended body text;
- a duplicate header;
- the wrong domain;
- a date before the deal;
- the wrong amount format;
- a credit alert sent to a different `To:` address (the self-transfer attack, T30);
- a shared-provider `d=` signature (T27);
- a debit alert to a different recipient (T31);
- `To:` missing from `h=`.

### 4.2 Contracts (`contracts/`, soroban-sdk 30)

Use typed errors (`#[contracterror]`), emit events for every state change, use `require_auth` everywhere it applies, and add no admin backdoors to user funds. Panics in the verifier are expected (a failed proof aborts the transaction); design the call flow around that.

#### `nfa-escrow`
**Storage:**
- `Config`: admin, registry, verifier, arbitration, allowed assets (USDC first, EURC later), default window W, pay expiry, min bond, max deal size.
- `Ad`: merchant, side (buy/sell USDC), asset, liquidity, rate (kobo per unit), min/max, bank ID, `account_last4`, `alert_email_hash` (salted), `name_hash` (salted), `bond_reserve`, `teller_signer: Option<Address>`, `protection_mode`, active.
- `TellerLastSeen(merchant)`: a timestamp.
- `OpenAmount(merchant, naira_kobo) → deal_id`: the uniqueness index.
- `Deal`:
  - parties: `locker`, `payer`, `merchant`
  - money: `asset`, `amount`, `naira_kobo` (the final unique amount)
  - naira recipient: `naira_recipient_bank_id`, `naira_recipient_email_hash` (may be zero for sell-side users), `naira_recipient_last4`, `naira_recipient_name_hash`
  - matching: `reference` (random, generated on-chain with `env.prng()`, a short human-typable form like `NFA-7F3K2Q`)
  - protection: `protection_mode` (`Teller` | `Classic`), `locker_bond`, `payer_bond`
  - timing: `created_at`, `pay_by`, `state`
  - proof outcome: `paid_claimed_at`, `nullifiers_used`
- `Nullifier(set)`: global.
- `Reputation(merchant)`: verified trades, volume, disputes, disputes lost, sum of release times.

**States:** `Open → Funded → PaidClaimed? → Released | Disputed → Resolved | Expired → Refunded`

**Functions (signatures indicative; refine and document):**
- `create_ad(merchant, …)`, `deposit_liquidity(ad_id, amount)`, `withdraw_liquidity(ad_id, amount)` (only funds not locked in deals), `set_ad_active(ad_id, bool)`
- `take_ad(ad_id, taker, amount) -> deal_id`
  - Taking a buy-USDC ad locks merchant liquidity into a deal.
  - For a sell-USDC ad, the taker deposits USDC as the locker.
- `release_with_proof(deal_id, proof, public_inputs)`
  - **Anyone can call it** (Teller relays it).
  - Requires a `credit` proof whose outputs match the deal:
    - `key_hash`, `dkim_domain_hash` and `from_domain_hash` valid in the registry for `naira_recipient_bank_id` at `timestamp`;
    - nullifier unused;
    - **recipient bound (required), per the template's binding method:** `to_hash == deal.naira_recipient_email_hash` (`ToAddress`), or last4 equal to `deal.naira_recipient_last4` (`BodyAccount`);
    - **unique amount equal (the primary match)**;
    - reference equal **only if the template exposes it**;
    - `timestamp ≥ created_at`.
  - Also valid in `PaidClaimed` and `Disputed` (late credit auto-resolves, section 1.1a).
  - Pays the **stored** payer.
- `claim_paid(deal_id, proof, public_inputs)`: same registry, nullifier, amount and timestamp checks with a `debit` proof, **plus a recipient match** (`recipient_last4 == deal.naira_recipient_last4` or `recipient_name_hash == deal.naira_recipient_name_hash`). Rejected for banks whose debit template can't show the recipient. → `PaidClaimed`, recording `paid_claimed_at`.
- `release_manual(deal_id)`: **locker's auth only.** Never `teller_signer`.
- `heartbeat(merchant)`: `teller_signer` auth → `TellerLastSeen(merchant) = now`.
- `finalize_default(deal_id)`: anyone; succeeds **only if** `PaidClaimed` **and** `default_ok` (section 1.1a, exact rules per protection mode) → pays the payer.
- `escalate_to_arbiter(deal_id)`: anyone; succeeds **only if** `PaidClaimed` **and** `now ≥ paid_claimed_at + 24h` **and** `default_ok` is false → dispute with no bonds.
- `flag_not_received(deal_id)`: the locker's auth, or `teller_signer` in Teller mode. The bond comes from `bond_reserve` (Teller mode) or the locker's wallet (Classic mode). Only while `PaidClaimed` and before `default_ok` becomes true → opens a dispute in `nfa-arbitration`.
- `refund_expired(deal_id)`: after `pay_by` with no claim → back to the locker (or the ad's liquidity).
- `apply_ruling(deal_id, ruling)`: **callable only by `nfa-arbitration`**.
- Views: `get_deal`, `get_ad`, `get_reputation`, `is_nullifier_used`.

**Reputation updates** happen on every terminal state. Release time = release ledger time minus `created_at`.

**Fees:** none in the MVP. Maybe a small protocol fee later, behind a config flag set to 0.

#### `nfa-registry`
- Entry: `bank_id → [KeyEntry { dkim_domain_hash, from_domain_hash, selector, key_hash, key_bits, binding_method, valid_from, valid_until, kind_mask }]`.
- `propose_key(...)` → executable after a **48h timelock** with `execute_key(proposal_id)`. Use a short configurable timelock on testnet for the demo, and say so in the README.
- `revoke_key(...)` takes effect **immediately** (emergency response).
- The admin is a multisig, or at least a 2-of-3 setup using OZ access control. Document it.
- `is_valid(bank_id, key_hash, dkim_domain_hash, from_domain_hash, timestamp) -> bool`. Both domains must match the same entry.
- Events for propose, execute and revoke. The web app shows a public changelog built from these events.

#### `nfa-verifier` (adapter)
- `verify(circuit_id, proof: Bytes, public_inputs: Vec<BytesN<32>>) -> PublicOutputs`
  - Routes to the official Noir verifier, which is either a deployed verifier contract per circuit or a library: follow the official integration.
  - Decodes the public inputs into a typed struct.
- The admin can register `circuit_id → verifier/vk`, behind the same timelock as the registry.
- Must have a **budget test** recording CPU and memory instructions per verification, written to `docs/BENCHMARKS.md`.

#### `nfa-arbitration`
- `open_dispute(deal_id, locker_bond)`: called only by the escrow.
- `match_bond(deal_id)`: the payer, within the evidence window. If they don't, `default_ruling` → the locker wins.
- `submit_evidence(deal_id, uri_hash)`: either party; the evidence is off-chain, with its hash on-chain.
- Arbiter set: `add_arbiter` / `remove_arbiter`. Assignment uses the PRNG among active arbiters, with a ruling deadline; if it's missed, the dispute is reassigned.
- `close_dispute(deal_id, reason)`: **callable only by the escrow** (e.g. `LateCredit`). Removes the dispute from the queue, charges no arbiter fee, and leaves bond refunds to the escrow.
- `rule(deal_id, winner)`: the assigned arbiter → calls `escrow.apply_ruling`. The loser's bond goes to the winner (most of it) and the arbiter (a fee).
- Shown to the arbiter: the debit proof's `session_id_hash`. The payer reveals the session ID off-chain, and the arbiter checks the hash matches; it's traceable with the banks.

#### `nfa-interface` (Rust crate)
- Typed client plus a helper: `verify_naira_payment(env, verifier, registry, proof, inputs, expected: Expected) -> Result<PaymentFacts, Error>`.
- A README with a 15-line example of another escrow using it.

**Contract tests (required):**
- A unit test for **every row of the threat model** (section 5).
- State machine property tests (proptest), checking:
  - funds are conserved;
  - no double release;
  - no release after refund;
  - nullifiers are never reused;
  - only valid transitions happen.
- An integration test with a **real proof** generated from a TESTBANK fixture, verified through the actual verifier, in the test environment.
- A budget test for the verifier.
- `cargo clippy -- -D warnings` and `cargo fmt --check` are clean.

### 4.3 Provers (`packages/prover`)
- **Input generation:** `.eml` → circuit inputs, using the bank template.
  - Normalise CRLF and handle Gmail "Show original" copy-paste.
  - Pick the DKIM signature whose `d=` matches the template.
- **Browser:** noir_js + bb.js in a **Web Worker**.
  - Shows progress and an estimated time.
  - **The email never leaves the device.** Add a test or check that no network call carries email bytes.
- **Node/native:** the `bb` CLI for Teller.
- **Benchmarks in `docs/BENCHMARKS.md`:** proving time in the browser and natively, peak memory, proof size, on-chain verification cost.

### 4.4 Teller agent (`apps/teller`)
Teller is core to the product: it's what makes auto-release happen.
- **Inbox sources,** pluggable; document the privacy trade-offs:
  1. A dedicated mailbox fed by a forwarding rule (check per bank that DKIM survives forwarding);
  2. IMAP with an app password, filtered by sender;
  3. Gmail API, read-only, with a strict query;
  4. A watched local folder of `.eml` files (used for tests and TESTBANK).
- **Pipeline:** new email → which bank template → parse (deterministic) → match open deals by reference and amount → native proof → `release_with_proof` through the relayer → notify.
- **Anomalies:** messages the payer, or holds the trade for the merchant to review:
  - partial payment ("₦5,000 still owed");
  - payment after `pay_by`;
  - a missing reference;
  - a duplicate reference;
  - a name mismatch (KYC name match, section 1.1a).
- **Telegram bot:**
  - Merchant commands: today's trades, pause or resume ads, approve a held trade, earnings.
  - Buyer queries: deal status.
  - The LLM (Claude API) answers free-form questions and writes human summaries.
- **Hard rule, enforced in code:** the LLM has **no signing capability** and can't trigger releases. Releases come only from the deterministic pipeline after a valid proof. Prompt-injection text inside an email or a chat message must not be able to change behaviour. Add a test with a malicious email body.
- **Runs locally:** `docker compose up teller` or `pnpm teller`. The config holds **only the scoped `teller_signer` key**, never the merchant's main signer, and it's never printed in logs. Teller doesn't need the main key: it releases through `release_with_proof`, which anyone can call.
- **Health and status:** a local `/healthz` endpoint, and status shown in the merchant dashboard through the API.

### 4.5 Web app (`apps/web`, Next.js + TypeScript + Tailwind)
**Pages:**
1. **Landing:** the fake-alert problem, how it works in 3 steps, a live counter of proof-verified trades read from the chain (never invented).
2. **Onboarding:** a passkey smart account with sponsored fees, plus an optional Varial or MetaMask connection.
3. **Marketplace:** ads showing rate, min/max, bank, **verified trades** and median release time. Filters.
4. **Deal page:**
   - The amount, the merchant's bank and masked account (full account details shown only to the taker), and the **reference to paste into the narration**, with a copy button and a warning.
   - Countdown, live state.
   - "I've paid", with an optional debit-proof upload (in-browser prover).
5. **Merchant dashboard:** ads and liquidity, open deals, Teller status, held trades, disputes, earnings, reputation.
6. **Dispute centre:** the timeline, evidence upload, bond status.
7. **Arbiter console:** the queue, evidence, the session-ID check, ruling.
8. **Proof explorer** `/proof/[dealId]`:
   - **Proven:** bank, amount, time, reference.
   - **Not revealed:** everything else in the email.
   - Plus the transaction hash, nullifier and verifier circuit ID.
9. **Registry** `/banks`: supported banks, keys (hash, valid from and until), the timelocked change log.
10. **Bank support matrix** (from `docs/BANKS.md`).
11. **Developers** `/developers`: SDK, Rust crate, MCP quickstart.

**UX quality bar:**
- Mobile-first (Nigerian users are on phones).
- Clear error messages: never `[object Object]`. Map contract errors to human text.
- Loading states, a toast with an explorer link for every transaction, dark and light themes, and accessible contrast.

### 4.6 API (`apps/api`)
- **Indexer:** Stellar RPC `getEvents` → Postgres, covering deals, ads, reputation, registry and disputes. Idempotent, resumable from a cursor.
- **Ads service:** off-chain metadata, such as the merchant display name and bank account details shown only to deal takers.
- **Notifications:** feeds Teller and the web app.
- **Relayer:** the fee-sponsorship endpoint, rate-limited per account, with a cap per deal and an allowlist of contract functions.
- Validate env at startup (zod) and fail fast with clear messages.

### 4.7 TESTBANK (`apps/testbank`)
- A local generator of **real DKIM-signed** RFC 5322 emails using its own RSA-2048 key:
  - domain `alerts.testbank.nfa`;
  - templates that mimic a Nigerian bank's credit and debit alerts in layout and field formats (fictional branding only; don't copy a real bank's logo or name).
- CLI and HTTP: `testbank credit --deal <id>` writes a signed `.eml`, or drops it into Teller's watched folder.
- Its key is registered in `nfa-registry` on testnet as bank `TESTBANK`, through the timelock flow.
- **This is how judges run the full flow without a Nigerian bank account.** The README must make that obvious.

### 4.8 SDK (`packages/sdk`) and MCP (`apps/mcp`)
- **`@nofakealert/sdk`:** typed wrappers generated from contract bindings (`stellar contract bindings typescript`), plus helpers:
  - `openDeal`, `proveAlert(eml)`, `releaseWithProof`, `claimPaid`, `flag`, `getDeal`, `watchDeal`.
- **`nfa-mcp`,** stdio MCP server, with tools:
  - `list_ads`, `open_deal`, `deal_status`, `submit_proof`, `raise_dispute`, `merchant_summary`.
  - Read-only tools by default; tools that write need explicit config.
  - Include a Claude Desktop config snippet in the README.
- **`AGENTS.md`:** how an AI coding agent builds, tests and runs everything.

### 4.9 Extended scope (required; the owner manages time, so nothing here is optional)
- **KYC-backed name match:** section 1.1a.
- **Banks:** GTBank, Opay, Kuda, Moniepoint, Access, Zenith, UBA, First Bank, PalmPay. One template per bank wherever Gate 0-style checks confirm DKIM alerts. Unsupported banks are listed honestly with the reason.
- **Assets:** USDC, EURC and USDT0, with the rate per asset in ads.
- **Merchant staking tiers:** a bigger bond reserve buys higher limits and a better ranking.
- **WhatsApp** as well as Telegram for Teller and buyer notifications.

### 4.10 Features added to raise the winning odds (all required)
1. **"Pay with Naira" checkout widget** (`packages/checkout`): an embeddable component plus a contract-to-contract integration, so any Stellar dApp can accept a naira bank transfer with proof. Ship a **second demo consumer:** a tiny sample dApp, e.g. "fund a freelance milestone with naira", calling `verify_naira_payment()` through `nfa-interface`. **This proves the building-block claim** instead of just stating it.
2. **Bank template kit:**
   - a CLI `nfa template test <file.eml>` that reports DKIM domain, selector, key size, `h=` coverage, `l=`, and which fields are extractable from headers vs body;
   - `docs/ADD_A_BANK.md` ("add your bank in 10 minutes").
   It runs fully locally. This turns bank coverage into a community effort, which is good for Code quality and adoption.
3. **Merchant onboarding wizard:**
   - checks the merchant's alert setup end to end (sends a ₦1-style test or uses their latest alert locally);
   - confirms the template matches and Teller can prove it;
   - only then lets them publish ads.
4. **Shareable proof receipt:** every released deal gets a public receipt page (and a downloadable PDF) showing what was proven and the transaction hash. Merchants share these as trust signals.
5. **Public stats page:**
   - read from the chain: proof-verified trades, volume, median release time, active merchants, disputes and outcomes;
   - plus "fake attempts blocked", counted off-chain by the app and Teller (failed proofs never reach the chain), clearly labelled as such.
   Never invent numbers.
6. **Pidgin English UI** alongside English, using i18n throughout. It's a market-fit signal, so get a native speaker (the owner) to review the strings.
7. **PWA:** installable, works on low-end Android, handles slow networks (optimistic UI plus retries), and supports push notifications for deal updates.
8. **Rate reference:** shows an **"indicative"** naira rate next to each ad, with its source named (display only, never used on-chain), so buyers can spot bad rates.
   - Prefer an official or neutral source over parallel-market quotes. Showing parallel-market naira rates has drawn regulator pressure in Nigeria before.
   - Label it clearly as indicative, not a quote.
9. **Deposit from any chain (CCTP):** merchants can top up ad liquidity with USDC from another chain through Circle CCTP. That uses a 2026 rail.
10. **Security extras:**
    - fuzz the escrow state machine (cargo-fuzz or proptest at higher case counts);
    - run available Soroban static analysers and document the findings and fixes in `docs/SECURITY_REVIEW.md`;
    - a `SECURITY.md` with a disclosure policy.
11. **Observability:** Teller metrics (proofs, proving time, failures) on the merchant dashboard; structured logs with no email content.
12. **Mainnet readiness doc** (`docs/MAINNET.md`): what changes for mainnet (multisig admin, arbiter recruitment, registry governance, a legal note on P2P framing as settlement protection, not an exchange). It shows judges there's a path beyond the hackathon.

---

## 5. Threat model (each row needs a named test; keep `docs/THREAT_MODEL.md` with the test names)

| # | Attack | Defence |
|---|---|---|
| T1 | Photoshopped screenshot | Only DKIM email proofs are accepted |
| T2 | Spoofed bank SMS | SMS isn't an accepted input |
| T3 | Real email with one digit edited | The DKIM signature fails |
| T4 | Unsigned text appended (`l=`) | Circuit rejects `l=`, or ignores bytes past it |
| T5 | Duplicate headers | Circuit rejects them |
| T6 | Email from a marketing or other domain | `d=` and `From` must match the registry's `dkim_domain_hash` and `from_domain_hash` in the same entry |
| T7 | Same email reused across deals | Global nullifier set |
| T8 | Email dated before the deal | `timestamp ≥ created_at` |
| T9 | Wrong or partial amount | Exact kobo match |
| T10 | Payment to a different account | `account_last4` match |
| T11 | Front-running a proof | The release destination is fixed when the deal is created |
| T12 | Bank DKIM key rotation | Validity windows in the registry |
| T13 | Malicious registry admin | Multisig, 48h timelock, events, public changelog, immediate revoke |
| T14 | Locker stalls after payment | Debit proof → default release after W |
| T15 | Debited but not credited, or reversal | Bonded flag, arbiter, session-ID trace |
| T16 | Griefing flags | Bond slashed, reputation hit |
| T17 | Payer doesn't answer a dispute | Default ruling to the locker after the evidence window |
| T18 | Arbiter misses the deadline | Reassignment |
| T19 | Stolen-account payment | KYC-backed name match (hold on mismatch), merchant limits, reputation |
| T20 | Inbox data leak | Local proving; only hashes and deal-public values are output |
| T21 | Prompt injection against Teller | The LLM has no signing power; deterministic pipeline; tested |
| T22 | Relayer abuse | Rate limits, function allowlist, per-deal cap |
| T23 | Withdrawing liquidity locked in deals | Only unlocked liquidity can be withdrawn |
| T24 | Reentrancy or double finalisation | State checked and updated before transfers; property tests |
| T25 | Payer proves a debit, the merchant is asleep, the transfer later reverses | Teller auto-flags after ~30 minutes with no credit; the default timer only runs while Teller is live; otherwise the deal goes to an arbiter after 24h |
| T26 | Bank cuts the narration short or drops it | Unique-amount matching (one open deal per merchant and amount); the reference is a secondary check |
| T27 | Alerts signed by a shared email-service domain (amazonses.com, sendgrid.net, mailgun.org) | Not accepted. Only a bank-owned `d=` counts; the registry pins `dkim_domain_hash` and `from_domain_hash` separately |
| T28 | Merchant goes offline to stall a buyer who has paid | No default win either way; escalation to an arbiter after 24h; reputation hit |
| T29 | Honest transfer delayed and auto-flagged | A late credit proof auto-resolves the dispute to the payer and refunds their bond |
| T30 | Self-transfer: a buyer sends the unique amount between their own accounts and proves their own credit alert | The credit proof must bind the recipient: `to_hash == deal.naira_recipient_email_hash` (salted) or the signed body's last 4 == `deal.naira_recipient_last4` |
| T31 | Payer proves a debit to the wrong recipient (e.g. a friend) | The debit template must show the recipient's last 4 or name, matched to `deal.naira_recipient_*`; otherwise `claim_paid` isn't supported for that bank |
| T32 | Teller's machine or key compromised | `teller_signer` can only heartbeat and flag. It can't call `release_manual`, withdraw liquidity or edit ads; releases need a valid proof |
| T34 | Sell deal where the credit proof goes to the wrong person | The recipient is stored per deal (`naira_recipient_*`), set from whoever receives the naira, never the ad's fields |
| T35 | Merchant turns a sure default loss into arbitration | `escalate_to_arbiter` requires `default_ok == false` |
| T36 | Two open deals with the same unique amount | `OpenAmount` index plus on-chain offset choice; `NoFreeAmount` error after 16 collisions |
| T37 | Late credit leaves the locker's bond or the arbiter queue dangling | The locker's bond goes back to the reserve and the escrow calls `close_dispute(LateCredit)` |
| T33 | Fake heartbeats to unlock the default timer | Heartbeats need `teller_signer` auth; only the merchant's own Teller can send them |

---

## 6. Gates (don't skip them)

### Gate 0: before Dec 14 (no code; the owner does the bank part)
Ask the owner to open real **GTBank and Opay** alert emails (a credit and a debit if possible) in Gmail → ⋮ → **Show original**, and report back **without** sharing private content:
- Is there a `DKIM-Signature` header? Its `d=` domain, `s=` selector, `a=` algorithm (rsa-sha256?), whether it has an `l=` tag, and its `h=` list (it must include from, subject and date, and `to` if the bank will use To-address binding; see the To: bullet below).
- **Is `d=` the bank's own domain, or an email service** (amazonses.com, mailgun.org, sendgrid.net…)? If several DKIM signatures are present, which one is the bank's? This decides what we pin in the registry. **A bank with only shared-provider signatures can't be supported.**
- **Is `To:` in the signed `h=` list, and does it show the customer's own email address?** (Required for recipient binding.)
- Does the **credit** alert show the receiving account's last 4 digits? Does the **debit** alert show the recipient's account last 4 digits or name?
- **Does the signed Subject contain the amount and credit/debit?** If so, header-only proofs work. Combined with unique amounts, this is the fast path.
- Are the amount, credit/debit type and reference in the **Subject** (cheap header-only proof) or only in the body?
- Is the narration/reference shown? A masked account number? A session ID on debits?
- Are alerts sent by email at all, or only by SMS or in-app?
- Fetch the public DKIM key size with `dig TXT <selector>._domainkey.<domain>`. That's public DNS, safe.

Record the results (no private data) in `docs/BANKS.md`. Also find the official Noir verifier for Soroban and its version (Resources tab) and note it in `docs/research/`.

### Gate 1: the spike, Dec 14 17:00 → Dec 16 21:00 UTC+1
**Done means:** one email → Noir proof → verified **on Stellar testnet** through `nfa-verifier`, with the cost measured.
- Do it with a TESTBANK email first. It's the fastest path, and the core of the judge flow.
- Then with one **real** bank alert. The owner runs it locally: the email stays in `~/nfa-private/`, and only the transaction hash goes into `docs/EVIDENCE.md`.

**NFA is final, so a blocked spike means escalating within NFA, never switching products.** If the Noir path isn't verifying on testnet by **Dec 16 21:00**, work down this ladder. Record every attempt and its measurements in `docs/DECISIONS.md`.
1. **Make the Noir proof cheaper:**
   - header-only extraction;
   - smaller max header length;
   - RSA-1024 vs 2048 where the bank's real key allows it;
   - check that the official verifier version matches the nargo/bb versions.
2. **Split verification across transactions,** if the official verifier supports it or the budget allows a staged design. Document it honestly.
3. **RISC Zero fallback** (section 3): a Rust guest with a DKIM crate, verified by Stellar's RISC Zero verifier, proved locally by Teller. Target: working by **Dec 17 21:00**.
4. **Circom zk-email + Groth16** on the P25 BN254 host functions, as a last resort.
5. **If all of these are blocked,** report to the owner with the exact error and cost numbers, and keep building everything that doesn't depend on the verifier behind the `nfa-verifier` interface: contracts, Teller, web, TESTBANK, tests. That way the product is complete the moment verification lands.

**Never** replace the proof with a trusted backend signature to make the demo work.

---

## 7. Build order (each phase has a definition of done; update `PROGRESS.md` after each)

1. **Repo scaffold** (after Dec 14 17:00):
   - Done when: monorepo layout, CI skeleton, `.gitignore` with `*.eml` and `.env`, local git identity verified, `docs/VERSIONS.md` filled in.
2. **Gate 1 spike** (above).
3. **Contracts core:**
   - escrow state machine, registry, verifier adapter, arbitration stub;
   - unit tests for T7–T14, T23 and T24;
   - deployed to testnet; contract IDs in `docs/EVIDENCE.md` and `.env.example`.
4. **Circuits complete:**
   - TESTBANK credit and debit with all the hardening and negative tests (T3–T6, T8);
   - at least one real bank template, if Gate 0 confirmed one.
5. **Provers:** browser and native; benchmarks recorded.
6. **Web happy path:** passkey onboarding → merchant creates an ad and deposits liquidity → buyer takes it → TESTBANK credit email → release. Working end to end on testnet.
7. **Teller:** watches a folder or IMAP → auto-prove → release → Telegram message; prompt-injection test (T21).
8. **Payer protection and disputes:** debit proof → `PaidClaimed` → default release; flag → dispute → bond match → ruling → slashing; arbiter console. Tests T14–T18.
9. **Reputation, proof explorer, registry page, bank matrix, developers page.**
10. **SDK, `nfa-interface` crate with example, MCP server, AGENTS.md.**
11. **Hardening:**
    - all threat-model tests named and passing; property tests;
    - CI green (fmt, clippy, contract tests, circuit tests, TypeScript typecheck, lint, unit tests, Playwright e2e on the happy path);
    - **reproducible build published to Stellar Registry** with a verified-source badge.
12. **One-command run:** `docker compose up` (web, API, Postgres, TESTBANK, local Teller) against the deployed testnet contracts. Tested from a fresh clone.
13. **Market evidence:** help the owner put the testnet build in front of 3–5 real Lagos P2P merchants (from their ambassador network and meetup community) and record **real** feedback, only quotes the owner confirms.
14. **Submission:** README, `docs/DEMO.md` script, demo video (the owner records it), `docs/SUBMISSION.md` (DoraHacks text), contract IDs and transaction hashes, real-bank evidence.
15. **Extended scope and odds-raising features** (4.9, 4.10): build them in parallel with or after phases 9–11 as the owner directs. They're required, not optional.

**Scope:** everything in this file is in scope; the owner manages time. Build in the order below so the riskiest and most important pieces are solid first. **Never** trade away threat-model tests, the one-command run or honesty in the README for more features. If the owner ever has to choose, report status and let them decide; never drop something silently.

### 7a. Build order by tier (an order, not cuts: all tiers get built)

**MUST (this is the working product):**
- Header-only credit proof for **TESTBANK** and **one real bank** (GTBank, if Gate 0 confirms it), with unique-amount matching.
- Escrow for **one direction** (user pays naira for the merchant's USDC), with the registry (48h timelock, short on testnet and documented), the global nullifier set, ads with liquidity, and `bond_reserve`.
- Teller: TESTBANK mailbox or folder plus IMAP → match → prove → submit → Telegram ping; heartbeat.
- Buyer web app: passkeys and sponsored fees, deal page with countdown, proof explorer, a minimal merchant dashboard.
- TESTBANK, with its DKIM key in the on-chain registry, so judges need no DNS setup.
- One real GTBank alert proven on testnet, with the transaction hash in `docs/EVIDENCE.md`.

**SHOULD:**
- Debit proof (same circuit lib, a different template) → `PaidClaimed`, Teller auto-flag, liveness-gated default timer, late-credit auto-resolve.
- Arbitration contract with full tests and a **bare-bones** arbiter console.
- KYC-backed name match, with hold-on-mismatch.

**THEN (all required):**
- Sell-USDC direction.
- Native prover for Teller, plus benchmarks against the browser prover.
- All banks in 4.9 that pass the checks.
- The full TypeScript SDK and the `nfa-interface` crate with docs and an example.
- The full MCP server (all tools in 4.8, Claude Desktop config, tests).
- The full dispute centre and arbiter console.
- Teller's Telegram and WhatsApp chat (the AI only explains and chats; the money path stays rule-based).
- Every feature in 4.9 and 4.10.

**Teller stays rule-based for money, always.** That's a strength to highlight, not a limitation.

### 7b. Target calendar (UTC+1)

| Dates | Work |
|---|---|
| Dec 14–16 | Riskiest part first: a real GTBank header-only Noir proof verified on testnet. Pin the Noir, bb and verifier versions on day 1. TESTBANK DKIM signer. |
| Dec 17 | **Go/no-go.** If verification doesn't fit the budget, switch to the RISC Zero fallback. |
| Dec 17–20 | Escrow and registry with tests; Teller pipeline (IMAP → prove → submit). |
| Dec 20–23 | Web app: passkeys, deal page, proof explorer, minimal merchant dashboard. |
| Dec 23–25 | Debit proof, payer protection, auto-flag and bond, threat-model tests. Plan honestly around Christmas. |
| Dec 26 | **Feature freeze.** Hosted live demo, `docker compose up`, test on a clean machine. |
| Dec 27–28 | README, video, benchmarks, real-bank proof transaction. **Submit on Dec 28.** |
| Dec 29 | Spare day only; DoraHacks gets slow near deadlines. |

---

## 8. Quality bar ("would another developer trust it and build on it?")
- Every package has a README; public functions have doc comments that explain *why*, not *what*.
- No dead code, no commented-out blocks, no `TODO` without a linked issue.
- Contract errors are typed and mapped to human messages in the UI.
- Logs never contain secrets or email content.
- Configuration lives in env files with zod validation; `.env.example` is complete.
- Release workflow: tagged builds produce the wasm hashes recorded in the README.

## 9. README requirements (judges clone and run it)
1. A 3-line summary: problem, solution, who it's for.
2. A GIF or screenshot of the fake failing and the real alert releasing.
3. **How to run** in one command, plus manual steps; no secrets needed for the TESTBANK flow.
4. Contract IDs, a transaction hash for each flow, and **one real-bank proof** transaction hash.
5. The both-proofs design and why (link `docs/ARCHITECTURE.md`).
6. Threat model table, with each row linked to its test.
7. Benchmarks.
8. Bank support matrix.
9. **What's real / what's mocked / limits:**
   - the registry is trusted but transparent;
   - auto-release needs email alerts;
   - bank templates need upkeep;
   - disputes involve a human;
   - testnet only.
10. SDK, Rust crate and MCP usage.
11. Built for Stellar Hacks: Full Orbit. Mention the team background (Scaffold Stellar 2025 winner, Lagos community meetup) briefly and factually.

## 10. Demo (write `docs/DEMO.md`; about 3 minutes)
**Demo rules:**
- Show an on-screen timer from "bank alert arrives" to "USDC released".
- Show the real GTBank proof transaction on stellar.expert.
- Keep the developer section under 15 seconds.
- Include a short voice note or quote from a real Lagos merchant, only if it really happened and the owner confirms it.

1. Hook: a real fake-alert screenshot and a real alert side by side. "They look the same. Only one of them can release money."
2. The buyer onboards with a passkey (no seed phrase, no XLM), takes an ad, copies the reference and pays.
3. The fake fails (it can't even be submitted). A real email with one digit edited: the proof fails, on screen.
4. The real alert lands. Teller pings on Telegram, and the USDC is released in seconds with no human involved.
5. Proof explorer: what was proven and what stayed private, plus the transaction hash.
6. Failure case: debit proof, reversal, a bonded flag, and the arbiter rules using the session ID.
7. For developers: one Rust call, the MCP server in Claude, the verified-source badge.
8. Close: "Every naira payment, provable. Fake alerts end here."

## 11. Working agreements for every session
- **Start of session:** run `date` (rule 0.1), read `PROGRESS.md` and `docs/DECISIONS.md`, then continue from the next unfinished item.
- **`PROGRESS.md` format:** one section per phase from section 7, with:
  - status (not started / in progress / done / blocked);
  - what works, with the command to verify it;
  - test counts;
  - known gaps.
  
  Plus a dated log at the bottom.
- **`docs/DECISIONS.md`:** every non-obvious choice (proof system, verifier integration, the timelock length on testnet, inbox source) with date, options and reason.
- **When blocked** by something only the owner can do (real bank email, GitHub repo creation, pushing, recording video, merchant interviews), ask clearly and keep working on something else meanwhile.
- **Run the tests before claiming anything works.** Paste real command output into `PROGRESS.md` when a phase completes.
- **Never weaken a security check to make a test or demo pass.**

## 12. Final self-check before submission (the grader will use this)
Check each area and write what runs and what's missing at the top of `PROGRESS.md`. No self-assigned scores (owner, 2026-12-26):
- **Working product (30):**
  - A fresh clone, then `docker compose up`, then the full TESTBANK flow works on testnet.
  - The real-bank proof transaction exists.
  - Disputes work end to end.
- **Innovation (25):** ZK bank-email proofs on Stellar, the both-proofs incentive design, Teller auto-release, "proof of naira payment" as a reusable building block.
- **Market fit (25):** the merchant flow is fast on mobile, real merchant feedback (truthful), and the bank matrix shows real coverage.
- **Code quality (20):**
  - CI green, threat model fully tested, property tests;
  - reproducible build plus Registry badge;
  - SDK, crate and MCP documented;
  - no secrets in the history.
