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

For a P2P platform (`nfa_attest`: open an order, get told when it's paid):

```ts
import { orderIdFor, openOrder, orders, verifyWebhook, webhookRegistration } from "@nofakealert/sdk";

const orderId = await orderIdFor("order-8812");                       // your own id, hashed
const { order } = await openOrder({ signer }, { orderId, bankId: "TESTBANK", recipientLast4: 1234, amountKobo: 5_000_000n });
console.log(`ask the buyer to send ${order.amount_kobo} kobo`);        // includes the unique offset
// either poll …
await orders().isVerified(signer.publicKey, orderId);
// … or register a webhook once (POST /v1/webhooks) and check each delivery:
const ok = await verifyWebhook(secret, rawBody, req.headers["nfa-signature"]);
```

Releasing is then up to the platform; a merchant's Teller proves the alert and submits it.

A runnable version of the deal flow, against the hosted desk on testnet:
`pnpm --filter @nofakealert/sdk example:buy`. It opened deal 12, which was released 13.5 s after the TestBank transfer.

| Export | What |
|---|---|
| `openDeal`, `releaseWithProof`, `claimPaid`, `flag`, `getDeal`, `watchDeal` | The deal lifecycle in one call each (`src/helpers.ts`) |
| `orderIdFor`, `openOrder`, `submitOrderProof`, `cancelOrder`, `watchOrder`, `orders(net)` | Platform orders on `nfa_attest` (`src/attest.ts`) |
| `checkReceipt({circuit, proof, publicInputs}, net)` | Re-check an alert receipt against Stellar: `verifier.verify`, `registry.is_valid`, `is_nullifier_used`. Never throws; returns the proven facts or a reason (`src/receipt.ts`) |
| `webhookRegistration(keypair, url)`, `verifyWebhook(secret, body, header)`, `signWebhook` | Register a webhook with the platform's key; check `nfa-signature: t=…,v1=…` (HMAC-SHA256, 5-minute tolerance, constant-time compare) |
| `resultOrThrow(tx)` | Turns a failed simulation into an error that `humanError` can read |
| `proveAlert(eml, { circuit, bankKeyPem, toSalt })` (`/prove`) | Local proof with `bb` (bb.js fallback); the email never leaves the machine |
| `clients(net, signer)`, `reader(net)` | Every contract method, and simulated reads that need no fee |
| `humanError(e, contract?)` | Contract error codes to sentences, per contract (never `[object Object]`) |
| `formatNaira`, `formatAsset`, `parseAsset`, `nairaFor`, `decodeReference` | Integer-only money formatting |
| `TESTNET` | Contract ids, RPC, circuits (`tb_credit`, `tb_debit`) |

Regenerate the bindings after a contract change: `pnpm --filter @nofakealert/sdk gen`.
