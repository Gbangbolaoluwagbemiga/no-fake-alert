# Demo script (under 3 minutes)

**The rule for this video:** the working loop is on screen inside the first 30 seconds. Explanation comes after the proof that it works.

**The spine: Open. Pay. Prove. Paid. Never twice.** Say each beat as it happens on screen, so the five words are the outline a viewer remembers. The pitch line stays "Fake alerts end here."

Everything here is live on testnet: https://no-fake-alert.vercel.app. Record at 1080p with a visible on-screen timer for step 2.

## Before recording

1. **Three browser windows:**
   - [/platforms](https://no-fake-alert.vercel.app/platforms), the fictional two-platform demo;
   - [/market](https://no-fake-alert.vercel.app/market), signed in with a passkey wallet that already has a little test USDC;
   - [stellar.expert](https://stellar.expert/explorer/testnet/contract/CCNJTA6N7TOYG2BHY72F2DBQZKJZLIMTUHMULSLTS66JBQ7ZPVYFW3Q6), on the escrow's page.
2. **Warm-up run:** do one buy beforehand, so the circuit and the passkey prompt are warm.
3. **Health check:** `curl https://api-production-01a06e64.up.railway.app/healthz` must show `"desk":{"ready":true`, and `curl https://api-production-01a06e64.up.railway.app/demo/platforms` must show `"webhooks":true`.

## The script

| Time | On screen | Say (roughly) |
|---|---|---|
| 0:00–0:08 | A fake transfer screenshot next to a real bank alert email | "They look the same. Only one of them can release money." |
| 0:08–0:35 | **Open · Pay · Prove · Paid.** On /platforms, Demo Platform A opens an order (**Open**). Press **Forged alert**: refused. Press **Pay**, start the timer. Teller's steps tick by: signature checked, matched, proved (**Prove**), verified on Stellar. The platform's signed webhook lands and the order shows **Released** (**Paid**). Stop the timer. | "Open: any P2P platform opens an order with one API call. Pay: the buyer makes a normal bank transfer. A fake alert gets nowhere. Prove: the real one, signed by the bank's mail server, is proven on the merchant's machine. Paid: verified on Stellar, and the platform gets a signed webhook. No support agent read a screenshot. About two hundred naira in network fees." |
| 0:35–0:45 | **Never twice.** Press **Reuse this alert on Platform B**: refused, "This alert was already used." | "Never twice: the same alert can't pay a second order, not even on a different platform. No single platform can build that alone." |
| 0:45–1:00 | **The agent.** The Teller timeline and `/healthz` metrics | "Teller is the agent that does what a merchant can't: it watches the inbox day and night, checks the bank's signature, proves the payment in seconds and submits it. Its key can heartbeat and flag; it can never move money." |
| 1:00–1:15 | Click **View tx**: stellar.expert shows `submit_proof` on `nfa_attest` | "The verdict is on-chain. A platform can check it with one read and trust nobody, us included." |
| 1:15–1:35 | **Proof receipt**: what was proven (bank, exact amount, recipient, reference, time) and what was never sent or published. /testbank: edit one digit and the DKIM check fails. | "The email never leaves the merchant's machine. Anyone can try it without a Nigerian bank account." |
| 1:35–1:45 | **Traders on any platform.** /verify: **Get a TestBank alert**, **Make the proof**, **Publish the receipt**, open the link. The receipt re-checks the proof on Stellar and is labelled **Demo receipt (TestBank)**, because anyone can make a TestBank alert. | "Not every platform will integrate on day one. A trader can prove their own alert in the browser and send the other side a link that checks itself on Stellar." |
| 1:45–1:55 | **The reference app.** /market: buy 3 USDC from *NFA Demo Desk*; Teller releases it from escrow in seconds. | "Our own marketplace is the reference app: the same proof releasing USDC from escrow." |
| 1:55–2:20 | **When things go wrong.** Debit proof, a "not received" flag with bonds, the arbiter console with the session-ID check. | "If money leaves the buyer's bank but doesn't arrive, both sides post bonds and an arbiter decides, with a bank session ID the buyer can't fake. A late credit settles it automatically." |
| 2:20–2:35 | **Who pays.** The first rows of [BUSINESS.md](BUSINESS.md) | "Our first customers are naira P2P platforms and OTC desks, who carry the cost of fake alerts today. The price we'll test is a small fee per verified order. No platform has signed up yet; that's next." |
| 2:35–2:48 | **For developers**, under 15 s: the SDK's `openOrder` and `verifyWebhook`, `verify_naira_payment()` in the crate, `/skill.md` | "One API call to open an order, one function to check a webhook." |
| 2:48–3:00 | Landing page | "Every naira payment, provable. Fake alerts end here." |

## Rules

- **Never say a platform has integrated or partnered.** The two platforms in the demo are fictional; say "designed for platforms to integrate".
- **Use only what's live.**
  - Don't show Telegram unless the owner's bot token is configured.
  - Don't show the KYC check without its MOCK label on screen.
- **Zero-knowledge is accurate** (UltraHonk with `UltraKeccakZKFlavor`, D-028), but the upstream ZK verifier is unaudited: don't call it audited. Say the email never leaves the merchant's machine.
- **Merchant quotes:** only real ones the owner confirms. If there are none, leave them out.
- **Real-bank proof:** show [`f48f8dce…4b83`](https://stellar.expert/explorer/testnet/tx/f48f8dceb49974b2ac54f1904038528e7096034f9030f343bdd76f5c430b4b83) on stellar.expert: a real ₦119 GTBank transfer verified on-chain; and [`96226d8b…e26b`](https://stellar.expert/explorer/testnet/tx/96226d8b4b3de23dad9ac21b17efdd0af89169548f4a4e1f570ae245a511e26b), a real ₦639 transfer that released escrowed USDC. Say that the live demo uses TestBank so viewers can try it without a Nigerian bank account.

## Backup clips (record once, in case the network stalls during the take)

- The /platforms run: forged alert refused, real alert verified, webhook received, reuse refused.
- A buy released by Teller, with the timer visible.
- The /testbank in-browser proof accepted by the verifier.
- The arbiter ruling on a dispute (e2e `dispute.spec` reaches it in about 5 minutes on testnet).
