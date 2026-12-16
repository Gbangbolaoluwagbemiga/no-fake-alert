# nfa-registry

The public list of bank DKIM keys that count. Each entry pins:
- the key hash;
- the signing domain (`d=`) and the `From:` domain as separate hashes (T6, T27);
- the selector;
- the key size;
- the recipient-binding method;
- a validity window (T12).

Testnet: `CDLIJBI3NTT3WIT54ZUHAWQSZ5OIN2RDHPR4MWGBD4WKDF3J4TS3H6Y6`.

- `propose_key` → `execute_key` after the timelock (48 h on mainnet, short on testnet: D-020).
- `revoke_key` takes effect immediately (T13).
- `is_valid(bank_id, key_hash, dkim_domain_hash, from_domain_hash, timestamp)`: both domains must match the **same** entry.
- `keys`, `banks` and `proposal` are views. Every change emits an event, and the web app's `/banks` page shows the changelog.

Build an entry from a public DKIM record: `pnpm --filter @nofakealert/scripts registry-entry`
(see [docs/ADD_A_BANK.md](../../docs/ADD_A_BANK.md)).
