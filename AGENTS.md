# AGENTS.md: building, testing and running No Fake Alert

For AI coding agents (and humans) working in this repo. `CLAUDE.md` is the product spec;
`docs/DECISIONS.md` explains every non-obvious choice. Read both before changing behaviour.

## Layout

| Path | What | Language |
|---|---|---|
| `contracts/` | Soroban contracts (cargo workspace, soroban-sdk 30): `nfa-escrow`, `nfa-registry`, `nfa-verifier`, `nfa-arbitration`, `nfa-match-fund`, and the `nfa-interface` crate | Rust |
| `circuits/` | Noir circuits: `lib` (DKIM, parsing, hashing), `testbank_*`, `gtbank_credit`, `opay_debit`, and the beta `zenith_credit` and `access_credit_*` | Noir 1.0.0 |
| `packages/bank-templates` | One definition per bank alert format | TS |
| `packages/prover` | `.eml` → circuit inputs; browser (bb.js) and native (`bb`) proving | TS |
| `packages/sdk` | `@nofakealert/sdk`: generated contract clients, readers, error messages | TS |
| `packages/checkout` | `PayWithNaira` embeddable widget | TS/React |
| `apps/api` | Indexer, fee relayer, hosted demo desk + Teller, match-fund demo, TestBank endpoints | TS (Hono) |
| `apps/teller` | Merchant agent: inbox → prove → release; heartbeat, auto-flag, Telegram | TS |
| `apps/testbank` | Fictional bank that DKIM-signs alerts (CLI + library) | TS |
| `apps/mcp` | `nfa-mcp` stdio MCP server | TS |
| `apps/web` | Next.js 16 app (shadcn, motion) | TS/React |

## Toolchain

- Rust stable with `wasm32v1-none`; stellar-cli 30.0.1.
- Noir: `scripts/install-noir-toolchain.sh` installs nargo 1.0.0 and bb 6.1.0 (checksums pinned). Proofs are zero-knowledge UltraHonk (`bb -t evm`); the on-chain circuits are registered for exactly this flavour (D-028). Then `export PATH="$HOME/.nargo/bin:$HOME/.bb/bin:$PATH"`.
- Node ≥ 22, pnpm 10 (`corepack enable`), then `pnpm install`.

## Test everything

```sh
(cd contracts && cargo fmt --check && cargo clippy --all-targets -- -D warnings && cargo test --workspace)
(cd circuits && nargo compile --workspace && nargo test --workspace)   # compile first: the TypeScript prover tests load circuits/target
pnpm -r typecheck && pnpm -r test
pnpm --filter @nofakealert/web e2e                                         # Playwright on real testnet, against localhost:3000
E2E_BASE_URL=https://no-fake-alert.vercel.app pnpm --filter @nofakealert/web e2e  # against production
```

Threat-model tests are named after their row (`t07_…`, `T21: …`); `docs/THREAT_MODEL.md` maps each row to its test. A change that weakens a check must not be made to get a test passing (CLAUDE.md §11).

## Run it

```sh
docker compose up --build            # web :3000, API :8787, Postgres; no secrets needed
pnpm --filter @nofakealert/api dev   # API alone; generates testnet keys into .local/ if none are set
pnpm --filter @nofakealert/web dev
pnpm --filter @nofakealert/testbank testbank credit --deal <id> --out teller-inbox/
```

## Change a contract

1. Edit, then `cargo test -p <crate>` (keep clippy and fmt clean).
2. Regenerate TS clients: `pnpm --filter @nofakealert/sdk gen`.
3. Deploy: `scripts/deploy-testnet.sh` (escrow, registry, arbitration) or `scripts/deploy-match-fund.sh`. Both use the `nfa-deployer` identity **by alias only**, and write ids to `deployments/testnet.json`. Then update `packages/sdk/src/network.ts`.
4. New error codes: add them to `packages/sdk/src/errors.ts` (per-contract tables), so the UI never shows a raw code.

## Change a circuit

`nargo test`, then `scripts/sync-web-circuit.sh` (CI fails if the web copy's bytecode differs). A new verification key goes through the verifier's timelocked `propose_circuit` / `execute_circuit`.

## Rules that are enforced on purpose

- Never print, log or commit a secret key, `.env` value or token. Never run `stellar keys show`. Before committing, grep the staged diff for `S[A-Z2-7]{55}`, `sk-`, `PRIVATE`, `SECRET` and `.eml`.
- Never commit a real bank email, account number, session ID or name. Only TestBank fixtures live in the repo.
- Teller's money path is deterministic: no LLM can sign or trigger a release (T21). The scoped teller key can only heartbeat and flag (T32).
- No AI attribution in commits, PRs or code comments.
