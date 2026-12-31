# No Fake Alert

**Make bank transfers provable.**

A payment screenshot can be edited. No Fake Alert (NFA) turns a supported bank's digitally signed alert email into a zero-knowledge proof that a Stellar contract can verify without ever seeing the email. The same signed alert can't pay two orders, even on different platforms using NFA.

Our first version proves naira payments in Nigeria, and it's live on Stellar testnet.

**I made five real naira transfers. Stellar testnet verified seven proofs from the banks' signed alerts. All USDC in the demo is test money.**

You can try the demo with no wallet and no Nigerian bank account.

![No Fake Alert home page: an alert whose bank signature the browser checks as you edit it](https://raw.githubusercontent.com/Gbangbolaoluwagbemiga/no-fake-alert/main/docs/media/landing.png)

## The problem

A merchant sees a screenshot saying a buyer has paid. If the merchant releases funds and the screenshot was fake, the buyer walks away with both sides of the trade. In Nigeria, traders call this a "fake alert" scam.

[Binance discontinued naira services in March 2024](https://www.binance.com/en-NG/support/announcement/detail/f9857dc2fea4448ba1fb8815d87d8144). Our first intended customers are Nigerian peer-to-peer trading platforms and over-the-counter desks that need a reliable way to check payments.

In a test-trading study by Breet, "over 45 percent" of traders were sent a fake screenshot ([BusinessDay](https://businessday.ng/bd-weekender/article/the-common-problems-with-p2p-inside-breets-new-report-on-nigerias-crypto-cashout-reality/)). Breet sells a competing service. The article gives no sample size, so this figure describes the study alone.

## How it works

Banks such as GTBank, OPay and Zenith sign their alert emails with DKIM. Changing a digit in the signed amount invalidates the signature.

1. **Open.** A platform opens an order. In the demo, the contract picks an amount that no other open NFA platform order for that recipient uses.
2. **Pay.** The buyer makes an ordinary bank transfer. The merchant's bank emails its usual alert.
3. **Prove.** Teller, the merchant's agent, checks the signature and creates a zero-knowledge proof that the bank reported a credit to the merchant for the exact amount at or after the order opened.
4. **Paid.** A Soroban contract verifies the proof and marks the order paid. Our [local timer](https://github.com/Gbangbolaoluwagbemiga/no-fake-alert/blob/main/scripts/e2e-attest.ts#L97-L119) measured 11 seconds from signing the TestBank alert to receiving confirmation in one [recorded run](https://stellar.expert/explorer/testnet/tx/198eb5692ee81f97114be77b7190d976fb924cf0af1e8131c96badb19c6f0142).
5. **Block reuse.** The contract records the signed alert as spent. It rejects any attempt to use that alert for a second order on the same platform or another one using NFA.

![One live run: the forged alert is rejected, the TestBank payment is proven, and reusing the alert on a second platform is refused](https://raw.githubusercontent.com/Gbangbolaoluwagbemiga/no-fake-alert/main/docs/media/platform-order-proven.png)

The screenshot shows a separate run on two fictional platforms using TestBank. Generating the proof alone took 3.2 seconds in this run. The shared demo server can take longer when it is busy.

Public inputs include the amount, bank identifier, last four account digits and alert time. The proof keeps the email body, sender's name and balance private.

## Proven with real banks

I made five real naira transfers into a GTBank account. Two transfers produced proofs from both banks, which is why Stellar testnet verified seven proofs in total. The USDC released from escrow was test money.

- **₦119:** GTBank's credit alert paid a platform order ([f48f8dce](https://stellar.expert/explorer/testnet/tx/f48f8dceb49974b2ac54f1904038528e7096034f9030f343bdd76f5c430b4b83))
- **₦639:** An earlier escrow contract released 0.1 test USDC. We recorded 19 seconds from the alert file arriving to Teller submitting the release call ([96226d8b](https://stellar.expert/explorer/testnet/tx/96226d8b4b3de23dad9ac21b17efdd0af89169548f4a4e1f570ae245a511e26b))
- **₦208:** An earlier escrow contract verified OPay's debit alert and then GTBank's credit alert ([1ee14a27](https://stellar.expert/explorer/testnet/tx/1ee14a272cf858030bcb2f011998db8564b1a8da18889bf464f18092808bf01e), [1e528c54](https://stellar.expert/explorer/testnet/tx/1e528c54bfc900bb09c73d504303dda590ddf1fae1fc6f7c309c7c6b5d7d4236))
- **₦1,025:** The OPay debit proof recorded a claim. The GTBank credit proof triggered the current escrow contract to release 0.625 test USDC ([7b5997f9](https://stellar.expert/explorer/testnet/tx/7b5997f9ecabca0347a61fbb2aaf62fdd74781bebcefa60138eafb08d6ff656f), [a774c876](https://stellar.expert/explorer/testnet/tx/a774c876ffb5b6329754ba7b1db44e49f50df9680219ac20d44cad27a3ce21f1))
- **₦938:** GTBank's credit alert paid an order on the live /platforms page ([bb4d38d4](https://stellar.expert/explorer/testnet/tx/bb4d38d43577cecc25f9e60a91becd0053d7aad74a2973ce66e1c4f5812e087a))

## Nigeria first, with room to expand

We started with naira to address the fake alerts reported by Nigerian traders. Merchants anywhere can face the same problem when they rely on screenshots. DKIM is a worldwide email standard, so other banks could use the same approach if they sign enough payment details. Adding one means checking a real alert, building a circuit for its format and registering the bank's key ([how to add a bank](https://github.com/Gbangbolaoluwagbemiga/no-fake-alert/blob/main/docs/ADD_A_BANK.md)). A new currency would also need its own amount limits, because today's are set for naira. Every bank we support today is Nigerian.

## Key features

- **Proof of payment for any platform.** A platform keeps its users, order book and escrow. It opens an order through our API and gets an on-chain result plus a signed webhook. The contract that records payments, `nfa_attest`, holds no funds and has no admin.
- **Cross-platform protection against alert reuse.** All platforms using NFA share one on-chain record of spent alerts. Once an alert pays an order, the contract refuses it on every platform using NFA.
- **Teller, the merchant's agent.** It runs on the merchant's computer or cloud account. Its key can report uptime and flag missing credits. Flagging a dispute can commit part of the merchant's reserved bond. The key alone cannot release escrow or choose who gets paid. No AI model makes payment decisions.
- **Verify an alert.** A trader on any platform can prove an alert in the browser and share a receipt link. The email never leaves the device.
- **A complete reference app.** Our USDC marketplace runs the harder cases too: a buyer who paid but wasn't credited, bonded disputes with an arbiter, and late transfers. It has passkey wallets and sponsored fees.
- **Optional identity check.** I completed a Didit identity check on the live site on December 28. In the reference marketplace, the TestBank desk checks the alert's sender against the buyer's verified name when available and holds mismatches for review. The current GTBank parser does not extract the sender's name.
- **Built for other developers.** There is a TypeScript SDK, a Rust crate, an MCP server and a checkout widget. A second app, the Naira Match Fund, already uses the same proof.

## Why Stellar

Protocol 25 (X-Ray) added BN254 and Poseidon host functions that "enable efficient on-chain verification of zk-SNARK proofs" ([SDF](https://stellar.org/blog/developers/announcing-stellar-x-ray-protocol-25)). Our verifier uses the BN254 functions. In a TestBank benchmark on the Soroban test host, proof verification and escrow release used 82.27 million CPU instructions, about 21% of the 400 million transaction limit we measured.

Our December 17 [order opening](https://stellar.expert/explorer/testnet/tx/85fdb05d9e425e2ecd5c8dd82920661e6aa97d3d85ff0e8fa1da604594b9fd04) and proof together cost 1.403 test XLM. In a December 30 sample of 25 calls of each type, the median fee was 0.238 test XLM to open and 0.166 to prove. Storage rent varied sharply. The ₦119 proof cost 424.69 test XLM and the ₦938 proof cost 0.15. Our [fee breakdown](https://github.com/Gbangbolaoluwagbemiga/no-fake-alert/blob/main/docs/BENCHMARKS.md#why-one-proof-cost-425-xlm) explains why we suspect a storage pricing threshold. We haven't measured mainnet fees.

## Who it's for

The first customers would be **naira P2P platforms and OTC desks**, which carry the cost of fake alerts in losses, appeals and support. A platform could integrate once and automate checks for its merchants. We plan to test a fee per verified order. We haven't launched pricing or established profitability ([business notes](https://github.com/Gbangbolaoluwagbemiga/no-fake-alert/blob/main/docs/BUSINESS.md)).

## Try the demo in about two minutes

1. Open [/platforms](https://no-fake-alert.vercel.app/platforms) and press **Get ₦200,000 test naira**.
2. On Demo Platform A, press **Open order**.
3. Press **Send a forged alert**. Teller rejects it, and nothing reaches the chain.
4. Press **Send ₦… from TestBank**. Teller proves the signed TestBank alert and the order is marked paid.
5. Press **Reuse the alert on Demo Platform B**. The demo opens a second order, simulates the refused proof submission, then attempts to cancel the order. The refusal itself costs no transaction fee.

TestBank is a fictional bank with a real signing key in our on-chain registry. The signature check and the proof are real. The demo uses test naira.

## Tech stack

- **Proofs:** Noir 1.0.0 and Barretenberg 6.1.0 (UltraHonk, zero-knowledge), verified on-chain with Nethermind's `rs-soroban-ultrahonk`
- **Contracts:** six Soroban contracts in Rust, soroban-sdk 30
- **App:** Next.js, TypeScript, Postgres, passkey smart accounts, sponsored fees
- **Run it locally:** `docker compose up`, with no personal credentials needed for the default demo. It connects to Stellar testnet

## Tested

- [CI](https://github.com/Gbangbolaoluwagbemiga/no-fake-alert/actions/runs/52940694721) passed 129 contract tests, 63 circuit tests and 371 TypeScript tests. Three additional TypeScript cases were skipped.
- The [full browser run](https://github.com/Gbangbolaoluwagbemiga/no-fake-alert/actions/runs/52940864725) passed 57 of 58 cases. The hosted run skips one name-check test that needs the local setup.
- The [threat model](https://github.com/Gbangbolaoluwagbemiga/no-fake-alert/blob/main/docs/THREAT_MODEL.md) maps 58 threats. It lists tests for 57 and documents the remaining risk of bank recalls.
- All six deployed Wasm files match their published [release checksums](https://github.com/Gbangbolaoluwagbemiga/no-fake-alert/releases). GitHub attestations verify build provenance for the repository.
- [The CI checker](https://github.com/Gbangbolaoluwagbemiga/no-fake-alert/blob/main/scripts/verify-claims.ts) checks cited transaction success and contract existence. For all seven bank proofs it also checks the contract, function, circuit, alert type, amount, test USDC movement and fee.

## What isn't done yet

- **Testnet only.** Both demo platforms are fictional. No external platform has integrated, and we know of no outside users. The [stats page](https://no-fake-alert.vercel.app/stats) can include wallets created by our tests and recordings.
- **Bank coverage.** GTBank credit alerts have paid orders. OPay debit alerts have supported payment claims. Zenith credit verification is in beta, and Access Bank proofs are test-only. Other banks are unsupported.
- **Trust and control.** NFA relies on bank signatures and a registry of bank keys. A timelocked 2-of-3 multisig controls the registry. On testnet, one person holds all three keys.
- **Alert reuse.** The guarantee applies to each signed alert. If a bank issues two separately signed alerts for one transfer, the second could match another eligible order for the same merchant and amount opened before that alert was dated. Two such orders cannot be open at once.
- **Hosted Teller.** A redeploy can lose pending alerts because the hosted service has no persistent disk.
- **Pending changes.** The source includes tested code to cancel pending bank-key or circuit changes. The deployed contracts lack that function.
- **Bank recalls.** A bank can reverse a transfer after verification. NFA cannot prevent that.
- **Audit status.** The [upstream OpenZeppelin audit](https://github.com/NethermindEth/rs-soroban-ultrahonk/tree/main/audits) covered commit `661db07`. The [verifier revision we use](https://github.com/Gbangbolaoluwagbemiga/no-fake-alert/blob/main/contracts/Cargo.toml), `1b40928`, came later and falls outside that audit.

## Read more

- Transaction evidence: [EVIDENCE.md](https://github.com/Gbangbolaoluwagbemiga/no-fake-alert/blob/main/docs/EVIDENCE.md)
- How it's built: [ARCHITECTURE.md](https://github.com/Gbangbolaoluwagbemiga/no-fake-alert/blob/main/docs/ARCHITECTURE.md)
- Bank support: [BANKS.md](https://github.com/Gbangbolaoluwagbemiga/no-fake-alert/blob/main/docs/BANKS.md)
