# No Fake Alert

**Fake bank alerts end here.** No Fake Alert (NFA) turns a bank's own signed email into a zero-knowledge proof that a naira payment arrived, and verifies it on Stellar. One alert pays one order, across every platform that uses it.

**Try it now, with no wallet and no Nigerian bank account:** https://no-fake-alert.vercel.app/platforms (Stellar testnet)

![No Fake Alert home page: a forged alert is stopped, the bank's signed alert marks the order paid](https://raw.githubusercontent.com/Gbangbolaoluwagbemiga/no-fake-alert/main/docs/media/landing.png)

## The problem

Binance ended its naira services in March 2024. Naira and USDC now change hands between strangers on smaller P2P platforms, OTC desks, Telegram and WhatsApp. Too often the merchant decides whether to release by looking at a screenshot or an SMS, and both are easy to fake. Nigerians call this scam the "fake alert".

In a test-trading study by Breet, "over 45 percent" of traders were sent a fake screenshot ([BusinessDay](https://businessday.ng/bd-weekender/article/the-common-problems-with-p2p-inside-breets-new-report-on-nigerias-crypto-cashout-reality/)). Breet sells a competing service and gives no sample size, so we treat the figure as indicative.

## How it works

Banks such as GTBank, Opay and Zenith sign their alert emails with DKIM. Change one digit and the signature breaks.

1. **Open.** A platform opens an order. The contract picks a unique naira amount.
2. **Pay.** The buyer makes an ordinary bank transfer. The merchant's bank emails its usual alert.
3. **Prove.** Teller, the merchant's agent, checks the signature and makes a zero-knowledge proof: this bank credited this exact amount to this merchant, after the order opened.
4. **Paid.** A Soroban contract verifies the proof and marks the order paid. This took 11 seconds from alert to verified in our [recorded run](https://stellar.expert/explorer/testnet/tx/198eb5692ee81f97114be77b7190d976fb924cf0af1e8131c96badb19c6f0142).
5. **Never twice.** That alert is now spent. Every platform's next attempt to use the same alert is refused.

![One live run: the forged alert is rejected, the real payment is proven, and reusing the alert on a second platform is refused](https://raw.githubusercontent.com/Gbangbolaoluwagbemiga/no-fake-alert/main/docs/media/platform-order-proven.png)

The picture is one live run on our two fictional demo platforms. The shared demo server is slower than our recorded run: here the proof alone took 31 seconds.

The amount, the bank, the account's last 4 digits and the time are public. The email itself, the sender's name and the balance aren't.

## Proven with real banks

I made five real naira transfers into a GTBank account. Each was proven from the banks' own signed emails and verified on Stellar testnet.

- **₦119:** GTBank's credit alert paid a platform order ([f48f8dce](https://stellar.expert/explorer/testnet/tx/f48f8dceb49974b2ac54f1904038528e7096034f9030f343bdd76f5c430b4b83))
- **₦639:** Teller released escrowed USDC, 19 seconds after it received the alert, with no manual approval ([96226d8b](https://stellar.expert/explorer/testnet/tx/96226d8b4b3de23dad9ac21b17efdd0af89169548f4a4e1f570ae245a511e26b))
- **₦208:** Proven from both sides: Opay's debit alert, then GTBank's credit alert ([1ee14a27](https://stellar.expert/explorer/testnet/tx/1ee14a272cf858030bcb2f011998db8564b1a8da18889bf464f18092808bf01e), [1e528c54](https://stellar.expert/explorer/testnet/tx/1e528c54bfc900bb09c73d504303dda590ddf1fae1fc6f7c309c7c6b5d7d4236))
- **₦1,025:** Both sides again, on the current escrow ([7b5997f9](https://stellar.expert/explorer/testnet/tx/7b5997f9ecabca0347a61fbb2aaf62fdd74781bebcefa60138eafb08d6ff656f), [a774c876](https://stellar.expert/explorer/testnet/tx/a774c876ffb5b6329754ba7b1db44e49f50df9680219ac20d44cad27a3ce21f1))
- **₦938:** GTBank's credit alert paid an order on the live /platforms page ([bb4d38d4](https://stellar.expert/explorer/testnet/tx/bb4d38d43577cecc25f9e60a91becd0053d7aad74a2973ce66e1c4f5812e087a))

## Key features

- **Proof of payment for any platform.** A platform keeps its users, order book and escrow. It opens an order through our API and gets an on-chain result plus a signed webhook. The contract that records payments, `nfa_attest`, holds no funds and has no admin.
- **Protection no single platform can build alone.** Spent alerts are recorded in one place for every platform, so the same alert can't pay a second order on another one.
- **Teller, an agent that can't move your money.** It runs on the merchant's own computer or cloud account, day and night. Its key can only report that it's running and flag a payment as not received, and no AI model is involved in payment decisions.
- **Verify an alert.** A trader on any platform can prove an alert in the browser and share a receipt link. The email never leaves the device.
- **A complete reference app.** Our USDC marketplace runs the harder cases too: a buyer who paid but wasn't credited, bonded disputes with an arbiter, and late transfers. It has passkey wallets and sponsored fees.
- **Stolen-account check with real ID.** A buyer verifies once per wallet with Didit (ID document and selfie), and it covers every later deal. I completed a real check on the live site on 2026-12-28. If the naira then comes from an account in someone else's name, Teller holds the trade for the merchant to review. You can also try it with a typed name, which is labelled as a mock.
- **Built for other developers.** There is a TypeScript SDK, a Rust crate, an MCP server and a checkout widget. A second app, the Naira Match Fund, already uses the same proof.

## Why Stellar

Protocol 25 (X-Ray) added BN254 and Poseidon host functions that "enable efficient on-chain verification of zk-SNARK proofs" ([SDF](https://stellar.org/blog/developers/announcing-stellar-x-ray-protocol-25)). Our verifier uses the BN254 functions. Verifying a proof and releasing USDC takes about 82M CPU instructions, 21% of one transaction's limit.

In our recorded run, opening and proving one order cost 1.403 test XLM, about ₦219 or $0.16 at the 2026-12-21 price. Nearly all of that is storage rent, and rent moves. The most recent orders cost about 0.40 test XLM. The ₦119 proof cost 424.69 because testnet was then storing more data than its target size; the ₦938 proof cost 0.15 ([breakdown](https://github.com/Gbangbolaoluwagbemiga/no-fake-alert/blob/main/docs/BENCHMARKS.md#why-one-proof-cost-425-xlm)). We haven't measured mainnet fees.

## Who it's for

The first customers would be **naira P2P platforms and OTC desks**, which carry the cost of fake alerts in losses, appeals and support. One integration replaces the manual check for all their merchants. We plan to charge per verified order. The pricing is a proposal: it isn't live, and we haven't shown it would be profitable ([business notes](https://github.com/Gbangbolaoluwagbemiga/no-fake-alert/blob/main/docs/BUSINESS.md)).

## Test it yourself in two minutes

1. Open [/platforms](https://no-fake-alert.vercel.app/platforms) and press **Get ₦200,000 test naira**.
2. On Demo Platform A, press **Open order**.
3. Press **Send a forged alert**. Teller rejects it, and nothing reaches the chain.
4. Press **Send ₦… from TestBank**. The real alert is proven and the order turns paid.
5. Press **Reuse the alert on Demo Platform B**. The contract refuses it.

TestBank is a fictional bank with a real signing key in our on-chain registry. The signature check and the proof are real; the naira is test money.

## Tech stack

- **Proofs:** Noir 1.0.0 and Barretenberg 6.1.0 (UltraHonk, zero-knowledge), verified on-chain with Nethermind's `rs-soroban-ultrahonk`
- **Contracts:** six Soroban contracts in Rust, soroban-sdk 30
- **App:** Next.js, TypeScript, Postgres, passkey smart accounts, sponsored fees
- **Run it locally:** `docker compose up`, with no secrets needed

## Tested

- 129 contract tests, 63 circuit tests and 365 TypeScript tests, all run in CI
- 50 browser tests, 36 of them on real testnet
- 58 threats listed: 57 name the test that covers them, and one is a stated limit with no defence in code ([threat model](https://github.com/Gbangbolaoluwagbemiga/no-fake-alert/blob/main/docs/THREAT_MODEL.md))
- All six deployed contracts match the public source at their release tags, checkable with `gh attestation verify`
- `verify-claims` re-checks every transaction and contract cited in our docs, decodes the seven real-bank proofs down to the naira amount, and runs in CI

## What isn't done yet

- **Testnet only.** We know of no outside users, and no platform has integrated. The two platforms in the demo are fictional, and I made all five real transfers. The [stats page](https://no-fake-alert.vercel.app/stats) counts wallets it doesn't recognise separately. Our browser tests and recordings create new wallets, so they show up there too.
- **Bank coverage is early.** GTBank credit and Opay debit alerts have paid or claimed on-chain. Zenith credit alerts are in beta: a real alert passes the live verifier, but no real Zenith transfer has paid an order. Access Bank proofs can be tested but can't pay anything yet. Other banks aren't supported.
- **You still trust some things:** the bank's email signature, and our registry of bank keys. A 2-of-3 multisig behind a timelock controls the registry, and on testnet one person holds all three keys.
- **"Never twice" covers the alert, not the transfer.** If a bank sent two separately signed emails for one transfer, the second could pay another order, but only one for the same merchant and exact amount that was opened before that email was dated. Two such orders can't be open at once.
- **Alerts can be lost in one case.** Our hosted Teller has no permanent disk yet, so an alert still waiting there is lost if we redeploy it.
- **One safety function isn't deployed.** Cancelling a pending bank-key or circuit change is in the source and tested, but not in the live contracts.
- **A bank can recall a transfer** after it was proven. No code prevents that.
- **The zero-knowledge verifier code is unaudited.**

## Links

- Live app: https://no-fake-alert.vercel.app
- Code: https://github.com/Gbangbolaoluwagbemiga/no-fake-alert
- Every transaction: [EVIDENCE.md](https://github.com/Gbangbolaoluwagbemiga/no-fake-alert/blob/main/docs/EVIDENCE.md)
- How it's built: [ARCHITECTURE.md](https://github.com/Gbangbolaoluwagbemiga/no-fake-alert/blob/main/docs/ARCHITECTURE.md)
- Bank support: [BANKS.md](https://github.com/Gbangbolaoluwagbemiga/no-fake-alert/blob/main/docs/BANKS.md)

## Team

Built by Gbangbola Oluwagbemiga Philip, founder of SecureFlow.
