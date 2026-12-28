# Who pays, what it costs, why they switch

This page covers the first customer, the cost and the price. Two ground rules:
- **Facts are sourced.** Every outside figure below has a source link.
- **Pricing is a proposal.** Nobody pays anything on testnet. No platform has agreed to integrate, and no merchant has agreed to a price. Interviews are owner-led and not done; see [PROGRESS.md](../PROGRESS.md), phase 13.

## The first buyer: naira P2P platforms and OTC desks

We don't compete with the platforms; we sell them the one check they can't do well alone. Our first customer is **a platform or OTC desk that settles naira with strangers**: P2P marketplaces, cash-out services, wallets with a P2P tab, OTC desks working over Telegram and WhatsApp. Today each one fights fake alerts alone, with appeals, support agents, frozen accounts and refunds.

What they get from one integration (open an order with an API call; release on a signed webhook or one on-chain read):
- **No manual payment check** for their merchants, and no screenshot appeals for their support team.
- **Protection no single platform can build:** an alert that paid an order on one platform can't pay one on another (shared nullifier set, T38), and an alert can't be steered to a look-alike order elsewhere (T39).
- **They keep everything else:** users, order book, escrow, fees, brand. NFA holds no funds and has no admin.

Behind each platform are the people who lose money when a fake alert works: **P2P merchants**, a person or small desk selling USDC for naira many times a day. They run Teller (or the platform hosts it for them). A merchant trading off-platform, in Telegram groups, can use NFA's own reference marketplace or open orders as their own "platform".

Why there are so many of them, and why they're exposed:
- **No big exchange holds the naira any more.** Binance P2P delisted every NGN pair on 2024-02-28 and ended all naira services in March 2024 ([Binance announcement](https://www.binance.com/en-NG/support/announcement/f9857dc2fea4448ba1fb8815d87d8144), [TechCrunch](https://techcrunch.com/2024/03/05/binance-to-halt-naira-services-amid-ongoing-regulatory-probe-in-nigeria)). Naira–USDC trades now settle between strangers: on smaller platforms, in Telegram and WhatsApp groups, and through OTC desks.
- **The volume is large.** Chainalysis puts Nigeria at about **$92.1 billion** in crypto value received from July 2024 to June 2025, the most in Sub-Saharan Africa. This is as reported by [Technext](https://technext24.com/2025/09/12/nigeria-fuels-ssa-205bn-crypto-surge/) and [Tekedia](https://www.tekedia.com/nigeria-processed-approximately-92-1b-in-crypto-transactions-from-july-2024-to-june-2025/).
- **Fake alerts are routine.** A test-trading study by Breet, reported by [BusinessDay](https://businessday.ng/bd-weekender/article/the-common-problems-with-p2p-inside-breets-new-report-on-nigerias-crypto-cashout-reality/) on 2025-12-13, found:
  - "Over 45 percent of [traders] were sent a fake screenshot";
  - fake alerts and forged proofs in "nine percent of the tested transactions".

  Breet sells a competing cash-out service and the article gives no sample size, so treat these as indicative.

Today a merchant defends against this by hand. They open their banking app, wait for the credit and compare the amount and narration, while the buyer pressures them to release. Every trade costs minutes of attention. Every mistake costs the whole trade.

## What NFA changes for a merchant

| Today | With NFA |
|---|---|
| Release after reading a screenshot or SMS | Release only on a proof of the bank's own DKIM-signed email. A screenshot can't even be submitted (T1–T3). |
| Check every credit by hand, and stay awake to do it | Teller proves the alert on the merchant's own machine and releases automatically. Measured **9–12 s** from alert to release on the hosted desk with zero-knowledge proofs ([BENCHMARKS](BENCHMARKS.md)). |
| A buyer self-transfers the exact amount and shows a real alert | The proof must show the merchant's own inbox (salted `To:` hash) and account digits (T30). |
| "I've paid": the merchant's word against the buyer's | A debit proof, a default timer, a bonded dispute and a session-ID check for the arbiter (T14–T18). |
| Reputation is screenshots of past trades | Every release has a public proof receipt (web and PDF) and on-chain counts of verified trades. |

**The core reason to switch:** NFA removes the manual check, which is the slowest and riskiest step of every trade. More trades per hour, and none lost to a forged alert.

## What it costs to run

| Item | Measured | Who bears it today |
|---|---|---|
| `release_with_proof` network fee | 0.18 to 0.49 XLM on testnet with zero-knowledge proofs ([tx 63727d71](https://stellar.expert/explorer/testnet/tx/63727d71f8f17c738bbac2f87dafa77c1eaa53d7bfd05e54cbb050e30d610a3b), release v4; [tx 220f2b33](https://stellar.expert/explorer/testnet/tx/220f2b33b9d92698a105bd23fb89a82a1d7466ba5b741a68954198936a8b570c), [tx 21c5651d](https://stellar.expert/explorer/testnet/tx/21c5651dfa05d6682a6e7c11e664a2f1025bdb9cd4779622c846f05f6f91dbbe)) | The relayer (sponsored fees) |
| `take_ad`, mostly rent for the deal's storage | 1.12 to 1.18 XLM ([BENCHMARKS](BENCHMARKS.md)) | The relayer |
| Proving | Free: native `bb` takes about 4 to 6 s on the merchant's machine, or about 14 s in a browser | The merchant's own hardware |
| Arbiter time | Only for disputes | The loser's bond pays the arbiter fee |

There's no prover server to rent. Proofs are made where the email already sits, which is also the privacy guarantee (T20).

## Proposed pricing (not live, not validated)

- **Platforms pay per verified order**, because they carry the fraud, support and appeal costs. A starting point to test: a flat fee per `payment_verified` (on the order of $0.05–$0.10), billed off-chain for the hosted API and webhooks. The contract itself stays free and open: anyone can open orders and read results without us.
- **On NFA's reference marketplace, the merchant pays**, because they're the one protected. Buyers pay nothing beyond the ad's rate.
- **How (marketplace):** a protocol fee on USDC released through `release_with_proof`, taken in the same transaction. It sits behind a config value that is **0 today** (CLAUDE.md §4.2, "Fees").
- **Starting point to test with merchants:** 0.1% of the released amount, with a floor that covers the sponsored network fees.
  - On a $100 trade that's $0.10.
  - Compare that with losing the whole $100 to one fake alert.
  - It's also small next to the ₦12–₦900 the same report says traders shave off a $50 cash-out.
- **Free:** manual release, the template kit, the SDK and self-hosted Teller. The fee applies only to automatic proof-released trades. This keeps the building block open for other apps, such as the match fund and the checkout widget.

## The other customers, later

1. **Stellar apps that want to accept a naira bank transfer** (marketplaces, payroll, escrows) through `verify_naira_payment()`, the SDK or the checkout widget. They'd pay per verification. `nfa_match_fund` on testnet shows the integration is real.
2. **Everyday Nigerians** buying or selling dollars with a passkey. They're served through merchants, not charged directly.

## What would prove us wrong

- **Platforms won't depend on an outside check for releases.** Mitigation: little to trust (`nfa_attest` holds no funds and has no admin, and the result is on-chain; the bank-key registry has a 2-of-3 admin behind a timelock), and the integration is one call. Unconfirmed until the owner talks to platforms.

- **Merchants won't forward alerts to a Teller.** That's the cost of auto-release: Teller needs read access to the inbox. Mitigations: a dedicated forwarding mailbox, and proving that happens only on the merchant's machine. This is unconfirmed until the owner's merchant interviews.
- **Banks drop or change their DKIM email alerts.** Templates need upkeep, and a bank with SMS-only alerts can't be supported. The template kit makes checking a bank a 10-minute job ([ADD_A_BANK](ADD_A_BANK.md)). Real-bank coverage is still the open Gate 0 item.
