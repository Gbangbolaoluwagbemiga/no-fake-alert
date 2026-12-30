# Final review: 30 December 2026

What was checked in this review, what changed, what is still open, and how to check it yourself. Everything runs on Stellar **testnet**.

## In short

- A Nigerian bank's signed alert email can be proven on Stellar, and that proof can release USDC or mark a platform's order paid. Five real naira transfers, made by the project's builder, produced seven proof transactions. All seven are decoded and checked against the ledger by a script.
- This review corrected claims, evidence, install steps and website problems. **No contract was redeployed.**
- **Nobody outside the project has used it yet.** There are no outside merchants, integrated platforms, partners or interviews.
- An alert waiting in the hosted cloud Teller can still be lost if that service is redeployed. The fix is tested but not switched on, because it is a paid disk.

## Deployment status

| Part | Status |
|---|---|
| Six contracts | Unchanged. Addresses are in [deployments/testnet.json](deployments/testnet.json) |
| `cancel_proposal` (registry and verifier) | **Source only.** Written and tested, not in the deployed contracts |
| API | Live, with this review's changes |
| Cloud Teller | Live from commit `4f29d2f`. Later commits change only a shared library it uses to read lists |
| Website | Live, with this review's changes |
| Cloud Teller's permanent disk | Not added |

## What was corrected

| Finding | What was done | Where to check |
|---|---|---|
| "Nothing to trust, including us" was too strong | Removed. You still trust the bank's email signature and our registry of bank keys, and the site and README say so | [README limits](README.md#whats-real-whats-mocked-whats-not-done), `/platforms` |
| "Never twice" was unclear | It now says what it covers: one signed alert pays once. It isn't a promise about the bank transfer behind the alert | [README limits](README.md#whats-real-whats-mocked-whats-not-done) |
| The deployment file named the deployer as `admin` | `deployer` and `governance` are now separate. Governance is a 2-of-3 account that controls four contracts; the other two have no admin | [deployments/testnet.json](deployments/testnet.json) |
| Transactions were only checked for success | `verify-claims` now decodes each real-bank proof: contract, function, circuit, alert type, naira amount, USDC moved and fee | [real-bank-evidence.json](deployments/real-bank-evidence.json) |
| It was unclear what each bank can do | One table: prove, pay an order, release a deal, checked with real alerts, used on-chain | [README](README.md) |
| A clean install failed 10 prover tests | The steps left out compiling the circuits. Added, then tried from a fresh clone | [README](README.md), [AGENTS.md](AGENTS.md) |
| The website listed fewer threats than the documents | Both list 58, and `verify-claims` compares them. 57 have tests; T56 is a stated limit | [THREAT_MODEL.md](docs/THREAT_MODEL.md) |
| Names typed under a mock ID check counted as verified on the live site | Removed there: only a real Didit check counts, and names typed earlier are ignored. A labelled mock remains for local runs without Didit keys | [D-055](docs/DECISIONS.md) |
| A genuine proof was called "rejected" when Stellar's server was busy | It now retries, then says it couldn't check. Only the contract's own refusal counts as a rejection | [D-056](docs/DECISIONS.md) |
| The home page sent over 2,000 requests to Stellar in 40 seconds, and one number never loaded | About 60 requests, and the number loads. A test caps it | [D-056](docs/DECISIONS.md) |
| Test totals differed between documents | Brought into line with the results below | [PROGRESS.md](PROGRESS.md) |

## Why one proof cost 425 XLM

Two proofs of the same kind had very different fees:

| | ₦119 transfer, 22 Dec | ₦938 transfer, 28 Dec |
|---|---|---|
| Total fee | 424.6891634 XLM | 0.1534059 XLM |
| Of which storage rent | 424.6813890 XLM | 0.1456410 XLM |
| Everything else | about 0.008 XLM | about 0.008 XLM |

**What the ledger shows.** Both did about the same work (132 million instructions) and wrote the same 1,672 bytes. The whole difference is storage rent. At the time of the first proof, testnet held 7.227 GB of contract data against a target of 7 GB. At 18:40:07 UTC that evening the network raised the target to 9 GB. A proof at 19:12 UTC, with 7.246 GB stored, paid 0.433 XLM in rent.

**What we conclude from it.** Being over the target is the likely cause, since Stellar raises rent steeply past it. This is an inference from the ledger's figures, not something the network states.

**What we don't know.** Mainnet fees haven't been measured, and a similar rise there can't be ruled out. Details: [BENCHMARKS.md](docs/BENCHMARKS.md).

## Tests performed

| Check | Result on 30 December |
|---|---|
| Contract tests | 129 passed, 0 failed |
| Circuit tests | 63 passed, 0 failed (fresh clone) |
| TypeScript tests, fresh clone without private bank emails | 366 passed, 8 skipped (360 run from the fresh clone, plus 6 tests added after it) |
| Same tests on the builder's machine, with those emails | 369 passed, 7 skipped |
| `verify-claims` | Passes: 190 transactions, 25 contracts, 37 documents, 7 real-bank proofs, governance, 58 threats |
| Is `verify-claims` able to fail? | Yes. With a wrong naira amount, USDC amount and governance account put in on purpose, it rejected all three |
| Browser suite on the live site | 56 tests: 54 passed, 1 skipped (T19, next row), 1 failed. The failure was the EURC trade: the demo desk had run out of test EURC, which only comes from Circle's web faucet. The test now returns what it uses ([run](https://github.com/Gbangbolaoluwagbemiga/no-fake-alert/actions/runs/52762482605)) |
| Held payment (T19), on a local stack | Passed. The live site takes only a real ID, so this test can't run there |

Skipped tests need something a clean clone doesn't have, such as a private bank email or a mail server. The README lists them.

### Website review

Fifteen pages were scanned for accessibility problems (WCAG A and AA rules) and for sideways scrolling at four widths: 390, 820, 1024 and 1440 pixels. The widest was scanned in both themes. Pages were also looked at by eye, and opened with Stellar or the API unreachable and on a slow connection.

Fixed:
- the header ran off the side of tablet screens, and merchant badges were squashed there;
- some text was too faint, mostly in the light theme;
- the first button of the demo was almost 2,000 pixels down on a phone. It is now about 700;
- code samples couldn't be scrolled with a keyboard;
- when data failed to load, pages said there was none (for example "No proof releases yet"). They now say it couldn't be loaded;
- one failed refresh could blank an open deal page;
- one unusable reply from the API could take down a whole page. There is now an error page with a retry button, and the menu stays;
- a finished deal still said it was waiting for the alert;
- the banks page described Zenith's recipient check wrongly, and a GTBank receipt named the TestBank circuit.

On a slow connection (50 KB/s with a 400 ms delay), headings appeared in about 2.4 to 2.9 seconds and pages finished loading in 16 to 20 seconds.

An automated scan finds only some accessibility problems. No screen reader was used and nobody with a disability tested the site.

### Restart test for the cloud Teller

The Teller container was replaced while an alert was waiting, in local Docker:
- **with a permanent disk,** the new container picked up the alert and finished handling it. It was held because no order matched;
- **without one,** which is how the hosted service runs today, the alert was lost.

This hasn't been tried on Railway. The disk is expected to cost under $0.15 a month on top of the plan. Setup and cost: [TELLER_CLOUD.md](docs/TELLER_CLOUD.md#keep-unfinished-alerts-across-redeploys).

## What is still open

**Use and evidence**
- No outside users, platforms or interviews. The business document has costs and a proposed price, and no revenue forecast.
- All five real transfers were made by the builder. The real alerts proven on-chain are GTBank credits and Opay debits. Zenith and Access are in beta.

**Trust and security**
- The zero-knowledge verifier code this depends on hasn't been audited.
- One person holds all three governance keys on testnet.
- In the deployed contracts, a wrong key proposal can't be cancelled while it waits; it can only be revoked after it runs.
- A proof shows that the bank's alert said the money arrived. It can't stop the bank recalling the money later (T56).
- GTBank signs with a 1024-bit key, which is weaker than the 2048-bit keys the other supported banks use.

**Reliability**
- An alert sent over HTTP to the hosted cloud Teller, and still waiting, is lost on a redeploy. Alerts from a mailbox are read again.
- The hosted demo desk keeps waiting alerts in memory only.

**Not finished**
- WhatsApp, Gmail access and a USDC transfer from another chain are built but haven't been run live.
- stellar.expert doesn't show its verified-source badge yet. The contract builds can be checked through GitHub's attestations instead.

## Check it yourself

Follow [the README's install steps](README.md) first, then:

```sh
cd contracts && cargo test --workspace && cd ..
cd circuits && nargo test --workspace && cd ..
pnpm -r test
pnpm --filter @nofakealert/scripts verify-claims
```

The reasons behind each change are in [DECISIONS.md, D-054](docs/DECISIONS.md).
