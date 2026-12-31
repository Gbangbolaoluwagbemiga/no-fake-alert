# Demo walkthrough

**[Watch the video](https://youtu.be/mi5sQTShSVU)** (3 min 56 s) · **[Try it yourself](https://no-fake-alert.vercel.app/platforms)** (no wallet, no Nigerian bank account)

The video shows the live website on Stellar testnet. This page says what happens in each part, how to repeat it, and what is real.

## What's real and what isn't

| | |
|---|---|
| **Real** | The zero-knowledge proofs, the contracts and every transaction, on Stellar testnet. The bank signature checks. The GTBank payment at 1:24, made with real naira |
| **Fictional** | Demo Platform A and Demo Platform B. TestBank, which has a real signing key in our on-chain registry so that anyone can try the whole flow |
| **Test money** | TestBank's naira, and all USDC and EURC |
| **Not yet** | Mainnet, and any outside platform or merchant. No platform has integrated |

Long waits are shortened in the video, with a "sped up" label on screen. The scenes were recorded in separate takes on 28 and 30 December 2026, so the GTBank scene shows an earlier version of the site's logo.

## Chapters

| Time | What you see |
|---|---|
| [0:00](https://youtu.be/mi5sQTShSVU?t=0) | **The problem.** On the home page, one digit of a signed alert is changed and the bank's signature breaks |
| [0:19](https://youtu.be/mi5sQTShSVU?t=19) | **Open.** A platform opens an order, and the contract picks a unique amount |
| [0:35](https://youtu.be/mi5sQTShSVU?t=35) | **Pay and prove.** A forged alert is rejected. Then a payment from TestBank is proven and the order is marked paid |
| [1:13](https://youtu.be/mi5sQTShSVU?t=73) | **Never twice.** The same alert is refused on the second platform |
| [1:24](https://youtu.be/mi5sQTShSVU?t=84) | **A real bank.** A real ₦938 transfer to a GTBank account pays an order |
| [1:54](https://youtu.be/mi5sQTShSVU?t=114) | **Verify an alert.** Anyone can prove an alert in the browser and share a receipt link |
| [2:12](https://youtu.be/mi5sQTShSVU?t=132) | **The reference marketplace.** A passkey wallet buys USDC, and the proof releases it from escrow |
| [2:42](https://youtu.be/mi5sQTShSVU?t=162) | **Telegram.** Deal updates arrive, and Teller's chat refuses to release money when told to ignore its rules |
| [2:56](https://youtu.be/mi5sQTShSVU?t=176) | **Paid but not credited.** The buyer proves the debit, both sides post bonds, and an arbiter rules |
| [3:16](https://youtu.be/mi5sQTShSVU?t=196) | **Banks.** What is supported today |
| [3:26](https://youtu.be/mi5sQTShSVU?t=206) | **For developers.** SDK, Rust crate and MCP server |
| [3:37](https://youtu.be/mi5sQTShSVU?t=217) | **Threat model.** Each attack, and what stops it |

## Repeat the main demo (about two minutes)

Open [/platforms](https://no-fake-alert.vercel.app/platforms).

| Step | What should happen |
|---|---|
| 1. Press **Get ₦200,000 test naira** | A TestBank account opens with that balance |
| 2. On Demo Platform A, press **Open order** | The order shows a unique amount, slightly different from the one you typed |
| 3. Press **Send a forged alert** | Teller, the merchant's agent, rejects it because the signature doesn't match. Your balance doesn't move and nothing reaches the chain |
| 4. Press **Send ₦… from TestBank** | The amount leaves your balance. Teller proves the bank's signed alert, and the order turns paid, with a link to the transaction |
| 5. Press **Reuse the alert on Demo Platform B** | The demo simulates the second proof submission. The contract refuses the already-used alert |

Our [recorded run](https://stellar.expert/explorer/testnet/tx/198eb5692ee81f97114be77b7190d976fb924cf0af1e8131c96badb19c6f0142) took 11 seconds on the [local timer](../scripts/e2e-attest.ts#L97-L119), from signing the TestBank alert to receiving confirmation. The shared demo server can take longer when it is busy.

## Repeat the other parts

- **Change an alert yourself:** edit the amount on the [home page](https://no-fake-alert.vercel.app). The signature check runs in your browser.
- **Make a receipt:** on [/verify](https://no-fake-alert.vercel.app/verify), create a demo alert, make the proof and publish the receipt. TestBank receipts are labelled as demos. On this page the email never leaves your browser.
- **Buy USDC:** on [/market](https://no-fake-alert.vercel.app/market), sign in with a passkey and buy from NFA Demo Desk. No seed phrase or XLM is needed.
- **Use your own bank:** the [same page as the main demo](https://no-fake-alert.vercel.app/platforms#own-bank) takes GTBank alerts, and Zenith alerts in beta. You send real naira to your own account, and we never hold it.
- **Run it all locally:** see [Run it yourself](../README.md#run-it-yourself). TestBank needs no secrets.

## The real bank transfers

The project's builder made five real naira transfers, all into their own GTBank account. Stellar testnet accepted seven proofs of the banks' own signed alerts. The ₦938 transfer is the one in the video.

| Transfer | Alert proven | Result | Transaction |
|---|---|---|---|
| ₦119 | GTBank credit | Platform order paid | [`f48f8dce…4b83`](https://stellar.expert/explorer/testnet/tx/f48f8dceb49974b2ac54f1904038528e7096034f9030f343bdd76f5c430b4b83) |
| ₦639 | GTBank credit | USDC released from escrow | [`96226d8b…e26b`](https://stellar.expert/explorer/testnet/tx/96226d8b4b3de23dad9ac21b17efdd0af89169548f4a4e1f570ae245a511e26b) |
| ₦208 | Opay debit | Payer's claim recorded | [`1ee14a27…f01e`](https://stellar.expert/explorer/testnet/tx/1ee14a272cf858030bcb2f011998db8564b1a8da18889bf464f18092808bf01e) |
| ₦208 | GTBank credit | USDC released from escrow | [`1e528c54…4236`](https://stellar.expert/explorer/testnet/tx/1e528c54bfc900bb09c73d504303dda590ddf1fae1fc6f7c309c7c6b5d7d4236) |
| ₦1,025 | Opay debit | Payer's claim recorded | [`7b5997f9…656f`](https://stellar.expert/explorer/testnet/tx/7b5997f9ecabca0347a61fbb2aaf62fdd74781bebcefa60138eafb08d6ff656f) |
| ₦1,025 | GTBank credit | USDC released from escrow | [`a774c876…21f1`](https://stellar.expert/explorer/testnet/tx/a774c876ffb5b6329754ba7b1db44e49f50df9680219ac20d44cad27a3ce21f1) |
| ₦938 | GTBank credit | Platform order paid | [`bb4d38d4…087a`](https://stellar.expert/explorer/testnet/tx/bb4d38d43577cecc25f9e60a91becd0053d7aad74a2973ce66e1c4f5812e087a) |

The ₦639 and ₦208 releases ran on earlier versions of the escrow. Details of every run are in [EVIDENCE.md](EVIDENCE.md).

## What you still trust

- **The bank's email signature,** and our registry of bank keys. A 2-of-3 multisig behind a timelock controls the registry, and on testnet one person holds all three keys.
- **Scope of reuse protection.** The same signed alert cannot pay two orders. One transfer could generate two separately signed alerts, and the bank could recall a transfer after verification.
- **Unaudited verifier code.** The zero-knowledge code we build on is newer than its OpenZeppelin audit.

The full list is in [the README](../README.md#whats-real-whats-mocked-whats-not-done) and the [threat model](THREAT_MODEL.md).
