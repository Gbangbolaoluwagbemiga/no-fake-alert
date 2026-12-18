# nfa-mcp

A stdio MCP server, so Claude (or any MCP client) can check naira payment proofs on Stellar
and, if you allow it, act on them.

## Tools

**Read-only (always on):**

| Tool | For | What it answers |
|---|---|---|
| `order_status` | P2P platforms | Has this order's payment been proven? Reads the order on `nfa_attest`: `payment_proven`, the unique naira amount, reference, recipient (masked), expiry. Give the platform address and either the 64-hex `order_id` or your own `order_ref` (hashed with SHA-256, as the SDK's `orderIdFor` does). |
| `check_receipt` | Traders on any platform | Is this alert receipt real? Takes a receipt link (`…/r/<id>`) or id, fetches the bytes and **re-verifies them on Stellar** (verifier, registry, nullifier set). The receipt store isn't trusted: altered bytes fail. Reports bank, amount, account digits, time, and warns if the same alert has several receipts. |
| `list_ads`, `deal_status`, `merchant_summary` | Reference marketplace | Ads, deal state and merchant reputation on `nfa_escrow`. |

**Write tools** appear only with `NFA_MCP_WRITE=1` and `NFA_MCP_SECRET` set to a **testnet** key:

| Tool | What it does |
|---|---|
| `open_order` | Opens an `nfa_attest` order with that key as the platform; returns the unique amount to tell the buyer. |
| `open_deal`, `submit_proof`, `raise_dispute` | Reference marketplace. `submit_proof` takes a **file path** (`eml_path`), proves that `.eml` locally, then submits: the email's contents never reach the model or any server. |

No tool can release funds on its own: a release needs a valid proof, checked on-chain.

## Claude Desktop

`claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "no-fake-alert": {
      "command": "pnpm",
      "args": ["--silent", "--dir", "/path/to/no-fake-alert", "--filter", "@nofakealert/mcp", "start"]
    }
  }
}
```

Optional env: `NFA_API_URL` (where receipt bytes are fetched from; default the hosted API).

## Tests

`pnpm --filter @nofakealert/mcp test`: 18 tests. Three run live against testnet:
- the stdio server starts and lists real ads;
- `order_status` reads an order that a proof verified;
- `check_receipt` proves the TestBank fixture locally, has the real verifier accept it, then sees it rejected with one public input changed.
