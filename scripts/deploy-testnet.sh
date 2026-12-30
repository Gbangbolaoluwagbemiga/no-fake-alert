#!/usr/bin/env bash
# Deploys the No Fake Alert contracts to Stellar testnet and wires them together.
#
#   scripts/deploy-testnet.sh            # registry, escrow, arbitration (reuses the live verifier)
#   DEPLOY_VERIFIER=1 scripts/deploy-testnet.sh   # also a fresh verifier, with the TestBank circuits proposed
#                                                 # (zero-knowledge UltraHonk, D-028; 5-min timelock again)
#   REUSE_REGISTRY=1 scripts/deploy-testnet.sh    # keep the live registry and its executed bank keys
#   DEMO_ARBITER=G... scripts/deploy-testnet.sh   # register the API's hosted demo arbiter (public address)
#   WASM_DIR=dir scripts/deploy-testnet.sh        # deploy prebuilt wasm (scripts/deploy-release.sh passes the
#                                                 # attested GitHub release artifacts) instead of building
#
# Uses the dedicated `nfa-deployer` identity by alias only. Writes contract ids to
# deployments/testnet.json. Timelocks are 300 s on testnet (48 h on mainnet): docs/DECISIONS.md.
set -euo pipefail
cd "$(dirname "$0")/.."

NET=testnet
SRC=nfa-deployer
TIMELOCK=300
WASM=${WASM_DIR:-contracts/target/wasm32v1-none/release}
# Circle's testnet USDC (issuer GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5)
USDC=$(stellar contract id asset --asset USDC:GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5 --network $NET)
# Circle's testnet EURC (issuer GB3Q6QDZYTHWT7E5PVS3W7FUT5GVAFC5KSZFFLPU25GO7VTC3NM2ZTVO, home domain circle.com)
EURC=$(stellar contract id asset --asset EURC:GB3Q6QDZYTHWT7E5PVS3W7FUT5GVAFC5KSZFFLPU25GO7VTC3NM2ZTVO --network $NET)
ADMIN=$(stellar keys address $SRC)

invoke() { stellar contract invoke --network $NET --source $SRC "$@"; }

[[ -n "${WASM_DIR:-}" ]] || (cd contracts && stellar contract build >/dev/null)

CIRCUIT_PROPOSALS='{}'
if [[ "${DEPLOY_VERIFIER:-0}" == 1 ]]; then
  stellar contract deploy --network $NET --source $SRC --wasm $WASM/nfa_verifier.wasm --alias nfa-verifier \
    -- --admin "$ADMIN" --timelock_secs $TIMELOCK
  VERIFIER=$(stellar contract alias show nfa-verifier --network $NET)
  # Verification keys are derived here from the circuits compiled from source, never copied in.
  (cd circuits && nargo compile --workspace)
  VK_DIR=$(mktemp -d)
  # circuit_id:package:kind (0 credit, 1 debit). ProofSystem 1 = UltraHonkKeccakZk (bb -t evm).
  for c in tb_credit:testbank_credit:0 tb_debit:testbank_debit:1; do
    IFS=: read -r ID PKG KIND <<<"$c"
    bb write_vk -t evm -b "circuits/target/$PKG.json" -o "$VK_DIR/$PKG" >/dev/null
    PID=$(invoke --id "$VERIFIER" -- propose_circuit --circuit_id "$ID" --bank_id TESTBANK --kind "$KIND" \
      --binding 0 --proof_system 1 --vk "$(xxd -p "$VK_DIR/$PKG/vk" | tr -d '\n')")
    CIRCUIT_PROPOSALS=$(jq -c --arg id "$ID" --argjson p "$PID" '. + {($id): $p}' <<<"$CIRCUIT_PROPOSALS")
  done
  rm -rf "$VK_DIR"
fi
VERIFIER=$(stellar contract alias show nfa-verifier --network $NET)

if [[ "${REUSE_REGISTRY:-0}" == 1 ]]; then
  REGISTRY=$(stellar contract alias show nfa-registry --network $NET)
else
  REGISTRY=$(stellar contract deploy --network $NET --source $SRC --wasm $WASM/nfa_registry.wasm --alias nfa-registry \
    -- --admin "$ADMIN" --timelock_secs $TIMELOCK)
fi

# Staking tiers (bond reserve -> per-deal cap, 7-decimal units): Starter 0 -> 25, Verified 20 -> 100, Pro 100 -> 1,000.
ESCROW_CONFIG=$(jq -nc --arg admin "$ADMIN" --arg reg "$REGISTRY" --arg ver "$VERIFIER" --arg usdc "$USDC" --arg eurc "$EURC" '{
  admin: $admin, registry: $reg, verifier: $ver, arbitration: null, assets: [$usdc, $eurc],
  window_teller: 600, window_classic: 900, auto_flag_after: 180, pay_window: 3600, refund_grace: 3600,
  escalate_after: 1800, min_bond: "20000000", bond_bps: 500, arbiter_fee_bps: 1000,
  max_deal: "10000000000",
  tiers: [{min_reserve: "0", max_deal: "250000000"}, {min_reserve: "200000000", max_deal: "1000000000"},
          {min_reserve: "1000000000", max_deal: "10000000000"}]}')
ESCROW=$(stellar contract deploy --network $NET --source $SRC --wasm $WASM/nfa_escrow.wasm --alias nfa-escrow \
  -- --config "$ESCROW_CONFIG")

ARB_CONFIG=$(jq -nc --arg admin "$ADMIN" --arg esc "$ESCROW" '{admin: $admin, escrow: $esc, evidence_window: 86400, ruling_window: 172800}')
ARBITRATION=$(stellar contract deploy --network $NET --source $SRC --wasm $WASM/nfa_arbitration.wasm --alias nfa-arbitration \
  -- --config "$ARB_CONFIG")

invoke --id "$ESCROW" -- set_config --new_config "$(jq -c --arg arb "$ARBITRATION" '.arbitration = $arb' <<<"$ESCROW_CONFIG")"
invoke --id "$VERIFIER" -- set_consumer --consumer "$ESCROW" --allowed true
# The escrow this replaces may no longer consume alerts.
OLD_ESCROW=$(jq -r '.escrow // empty' deployments/testnet.json 2>/dev/null || true)
if [[ -n "$OLD_ESCROW" && "$OLD_ESCROW" != "$ESCROW" ]]; then
  invoke --id "$VERIFIER" -- set_consumer --consumer "$OLD_ESCROW" --allowed false
fi
if [[ -n "${DEMO_ARBITER:-}" ]]; then
  invoke --id "$ARBITRATION" -- add_arbiter --arbiter "$DEMO_ARBITER"
fi

# TESTBANK's DKIM key, hashed from the public key itself (not from a proof). Proposed only if the
# registry doesn't already list this exact key hash (the hash covers the circuit's key encoding,
# so a circuit-library upgrade can change it: D-028).
ENTRY=$(pnpm -s --dir scripts registry-entry --key ../fixtures/testbank/keys/nfa2026._domainkey.alerts.testbank.nfa.txt \
  --dkim-domain alerts.testbank.nfa --from-domain testbank.nfa --selector nfa2026 --binding ToAddress --kinds credit,debit)
KEY_HASH=$(jq -r .key_hash <<<"$ENTRY")
PROPOSAL=null
if ! invoke --send=no --id "$REGISTRY" -- keys --bank_id TESTBANK | jq -e --arg h "$KEY_HASH" 'any(.[]; .key_hash == $h and (.revoked | not))' >/dev/null; then
  PROPOSAL=$(invoke --id "$REGISTRY" -- propose_key --bank_id TESTBANK --entry "$ENTRY")
fi

mkdir -p deployments
PREV=$(cat deployments/testnet.json 2>/dev/null || echo '{}')
# Merge, so ids written by other scripts (e.g. match_fund) survive.
jq --arg v "$VERIFIER" --arg r "$REGISTRY" --arg e "$ESCROW" --arg a "$ARBITRATION" --arg u "$USDC" \
  --arg eurc "$EURC" --arg admin "$ADMIN" --argjson p "$PROPOSAL" --argjson c "$CIRCUIT_PROPOSALS" --argjson t $TIMELOCK \
  '. + {network: "testnet", deployer: $admin, usdc: $u, eurc: $eurc, verifier: $v, registry: $r, escrow: $e, arbitration: $a,
    timelock_secs: $t, pending: {registry_testbank_proposal: $p, verifier_circuit_proposals: $c}}' <<<"$PREV" > deployments/testnet.json
cat deployments/testnet.json
echo "After ${TIMELOCK}s, anyone may activate the pending proposals:"
[[ "$PROPOSAL" != null ]] && echo "  stellar contract invoke --network $NET --source $SRC --id $REGISTRY -- execute_key --proposal_id $PROPOSAL"
for PID in $(jq -r '.[]' <<<"$CIRCUIT_PROPOSALS"); do
  echo "  stellar contract invoke --network $NET --source $SRC --id $VERIFIER -- execute_circuit --proposal_id $PID"
done
