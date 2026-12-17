#!/usr/bin/env bash
# Deploys nfa-match-fund (the second app on verify_naira_payment) against the live verifier
# and registry, and allowlists it as a nullifier consumer so an alert used here can never
# also settle an escrow deal (and vice versa). Uses the nfa-deployer identity by alias only.
set -euo pipefail
cd "$(dirname "$0")/.."

NET=testnet
SRC=nfa-deployer
WASM=${WASM_DIR:-contracts/target/wasm32v1-none/release}
VERIFIER=$(jq -r .verifier deployments/testnet.json)
REGISTRY=$(jq -r .registry deployments/testnet.json)

[[ -n "${WASM_DIR:-}" ]] || (cd contracts && stellar contract build --package nfa-match-fund >/dev/null)
FUND=$(stellar contract deploy --network $NET --source $SRC --wasm $WASM/nfa_match_fund.wasm --alias nfa-match-fund \
  -- --verifier "$VERIFIER" --registry "$REGISTRY")
stellar contract invoke --network $NET --source $SRC --id "$VERIFIER" -- set_consumer --consumer "$FUND" --allowed true
jq --arg f "$FUND" '.match_fund = $f' deployments/testnet.json > deployments/testnet.json.tmp && mv deployments/testnet.json.tmp deployments/testnet.json
echo "nfa-match-fund: $FUND (consumer on $VERIFIER)"
