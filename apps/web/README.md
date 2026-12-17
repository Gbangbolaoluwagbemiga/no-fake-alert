# Web app

Next.js 16, Tailwind 4, shadcn/ui and Motion. Live at https://no-fake-alert.vercel.app.

| Route | What |
|---|---|
| `/` | The fake-alert problem, how it works, live proof-verified counters read from the chain |
| `/market` | Buy or sell USDC. Ads show live Teller status, proof-verified trades and the CBN indicative rate |
| `/deal/[id]` | Pay (buy) or get paid (sell), with a countdown, a live Teller timeline, payer protection and disputes |
| `/merchant` | Onboarding wizard (one alert proven end to end before ads unlock), ads, liquidity, bond reserve, Teller heartbeat, releases by proof |
| `/disputes`, `/arbiter` | Dispute centre (evidence, bonds) and arbiter console (session-ID check, ruling) |
| `/proof/[dealId]`, `/proofs` | Proof receipts: what was proven, what was never sent or published, the tx |
| `/banks` | Registry keys and the timelocked changelog |
| `/testbank` | Sign a TestBank alert, check DKIM with WebCrypto, prove it in the browser |
| `/fund` | Naira Match Fund, the second app on `verify_naira_payment` |
| `/stats`, `/developers` | On-chain stats (plus clearly labelled off-chain counters), SDK/crate/MCP quickstart |

- **Wallets:** passkey smart accounts (Smart Account Kit) with fees sponsored by the API's relayer.
- **Proving:** in a Web Worker with bb.js. COOP/COEP headers enable threads.

```sh
pnpm --filter @nofakealert/web dev                                   # :3000, against NEXT_PUBLIC_API_URL
E2E_BASE_URL=https://no-fake-alert.vercel.app pnpm --filter @nofakealert/web exec playwright test --project=desktop
```

There are 15 Playwright tests (11 spec files) on real testnet: buy, mobile, passkey, merchant (through the onboarding wizard),
onboarding refusals (wrong inbox, edited alert, not an email), two dispute flows, TestBank (T1/T3 and T20), the match fund, sell,
the PDF receipt, PWA (manifest, offline, push key) and Pidgin.
