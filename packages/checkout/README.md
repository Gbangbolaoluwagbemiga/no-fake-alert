# @nofakealert/checkout: "Pay with Naira"

An embeddable React component that lets any Stellar dApp accept a Nigerian bank transfer,
settled by a proof of the payee's bank alert. It has no CSS framework dependency and is
themed through props.

```tsx
import { PayWithNaira } from "@nofakealert/checkout";

<PayWithNaira
  request={{ amountKobo: 1_600_000n, reference: "NFA-7F3K2Q", payee: { bank: "TestBank", accountName: "IKORODU COMMUNITY SCHOOL", accountNumber: "0123456789" } }}
  onPaid={async () => ({ tx: await settleViaTeller() })}     // payee's Teller proves the credit alert
  // or: prove={(eml) => proveInBrowser(eml)} submit={(p) => myContract.settle(p)}
  explorerTx={(h) => `https://stellar.expert/explorer/testnet/tx/${h}`}
/>
```

The host contract calls `verify_naira_payment` from [`nfa-interface`](../../contracts/nfa-interface).
Live example: the Naira Match Fund at `/fund` (contract `nfa-match-fund`), and `apps/web/e2e/fund.spec.ts`.
`src/core.ts` holds the framework-free parts: formatting, validation, payment instructions and public-input splitting (7 tests).
