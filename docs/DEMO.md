# Demo script (under 3 minutes)

**The rule for this video:** the working loop is on screen inside the first 30 seconds. Explanation comes after the proof that it works.

Everything here is live on testnet: https://no-fake-alert.vercel.app. Record at 1080p with a visible on-screen timer for step 2.

## Before recording

1. **Two browser windows:**
   - [/market](https://no-fake-alert.vercel.app/market), signed in with a passkey wallet that already has a little test USDC;
   - [stellar.expert](https://stellar.expert/explorer/testnet/contract/CBRCERVBEHC4V4CFGBJYVFMH2Q6TZBVWWKOR24T4AEMFADGEREH5OQPW), on the escrow's page.
2. **Warm-up run:** do one buy beforehand, so the circuit and the passkey prompt are warm.
3. **Health check:** `curl https://api-production-01a06e64.up.railway.app/healthz` must show `"desk":{"ready":true`.

## The script

| Time | On screen | Say (roughly) |
|---|---|---|
| 0:00–0:08 | A fake transfer screenshot next to a real bank alert email | "They look the same. Only one of them can release money." |
| 0:08–0:30 | **The loop.** Buy 3 USDC from *NFA Demo Desk*, confirm with the passkey. On the deal page press **Try a fake alert**: it's stamped **FORGED**. Press **Send ₦…** and start the timer. Teller's steps tick by: signature checked, matched, proved, verified, released. Stop the timer at "Released" (about 8–10 s). | "I pay naira. A fake alert can't even be submitted. The real one, signed by the bank's mail server, is proven and verified on Stellar, and the USDC is mine. No human checked anything." |
| 0:30–0:45 | Click **View tx**: stellar.expert shows `release_with_proof` on `nfa_escrow` | "This is the on-chain transaction. The escrow checked the proof through our verifier and the bank's key in the registry." |
| 0:45–1:15 | **Why it's new.** Open **Proof receipt**: what was proven (bank, exact amount, recipient, reference, time) and what was never sent or published. | "Nigerian banks sign their alert emails with DKIM. We prove that signature and the payment facts in a Noir circuit, and Soroban verifies the proof. The email never leaves the merchant's machine." |
| 1:15–1:35 | /testbank: edit one digit and the DKIM check fails. Then a genuine alert is proven in the browser (about 14 s) and `nfa_verifier` accepts it. | "Anyone can check this themselves, without a Nigerian bank account." |
| 1:35–2:05 | **When things go wrong.** The deal page's protection panel shows a debit proof, then a "not received" flag with bonds, then the arbiter console with the session-ID check. | "If the money leaves the buyer's bank but doesn't arrive, both sides post bonds and an arbiter decides, with a bank session ID the buyer can't fake. A late credit settles it automatically." |
| 2:05–2:30 | **Who pays.** The first rows of [BUSINESS.md](BUSINESS.md) | "Since Binance left naira P2P in 2024, merchants settle with strangers by reading screenshots. NFA removes that manual check. The price we'll test is 0.1% of a proof-released trade, paid by the merchant it protects." |
| 2:30–2:45 | **For developers**, under 15 s: `verify_naira_payment()` in the crate, the MCP server in Claude Desktop, `/skill.md` | "Any Stellar app can accept a naira transfer with one call. The match fund is a second app built on it." |
| 2:45–3:00 | Landing page | "Every naira payment, provable. Fake alerts end here." |

## Rules

- **Use only what's live.**
  - Don't show Telegram unless the owner's bot token is configured.
  - Don't show the KYC check without its MOCK label on screen.
- **Don't call the proofs zero-knowledge.** They're non-hiding UltraHonk proofs (D-001). Say "a proof of the bank's signed email", and say the email never leaves the device.
- **Merchant quotes:** only real ones the owner confirms. If there are none, leave them out.
- **Real-bank proof:** show it only after Gate 0 produces one. Otherwise say plainly that TestBank stands in for the bank side.

## Backup clips (record once, in case the network stalls during the take)

- A buy released by Teller, with the timer visible.
- The /testbank in-browser proof accepted by the verifier.
- The arbiter ruling on a dispute (e2e `dispute.spec` reaches it in about 5 minutes on testnet).
