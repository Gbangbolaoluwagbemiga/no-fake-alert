# @nofakealert/sdk

Typed clients for No Fake Alert's Soroban contracts, generated from the contracts with
`stellar contract bindings typescript`, plus the helpers an integrator needs.

```ts
import { openDeal, watchDeal, getDeal, releaseWithProof, claimPaid, flag, humanError, formatNaira } from "@nofakealert/sdk";
import { proveAlert } from "@nofakealert/sdk/prove"; // Node only: proves an .eml locally

const { deal } = await openDeal({ signer }, { adId: 0, amount: 20_000_000n });   // 2 USDC
console.log(`pay ${formatNaira(deal.naira_kobo)}`);                              // the unique amount
const stop = watchDeal(deal.id, (d) => console.log(d.state));                     // Funded → Released
```

A runnable version, against the hosted desk on testnet:
`pnpm --filter @nofakealert/sdk example:buy`. It opened deal 12, which was released 13.5 s after the TestBank transfer.

| Export | What |
|---|---|
| `openDeal`, `releaseWithProof`, `claimPaid`, `flag`, `getDeal`, `watchDeal` | The deal lifecycle in one call each (`src/helpers.ts`) |
| `proveAlert(eml, { circuit, bankKeyPem, toSalt })` (`/prove`) | Local proof with `bb` (bb.js fallback); the email never leaves the machine |
| `clients(net, signer)`, `reader(net)` | Every contract method, and simulated reads that need no fee |
| `humanError(e, contract?)` | Contract error codes to sentences, per contract (never `[object Object]`) |
| `formatNaira`, `formatAsset`, `parseAsset`, `nairaFor`, `decodeReference` | Integer-only money formatting |
| `TESTNET` | Contract ids, RPC, circuits (`tb_credit`, `tb_debit`) |

Regenerate the bindings after a contract change: `pnpm --filter @nofakealert/sdk gen`.
