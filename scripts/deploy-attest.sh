#!/usr/bin/env bash
# Deploys nfa-attest (proof of naira payment for any P2P platform) against the live verifier
# and registry. Then the 2-of-3 governance multisig (the verifier's admin since release v4)
# allowlists it as a nullifier consumer: an alert that verified a platform order can never
# also release an escrow deal or settle a match-fund pledge, and vice versa.
# Uses the nfa-deployer identity by alias only. The contract has no admin.
set -euo pipefail
cd "$(dirname "$0")/.."

NET=testnet
SRC=nfa-deployer
WASM=${WASM_DIR:-contracts/target/wasm32v1-none/release}
VERIFIER=$(jq -r .verifier deployments/testnet.json)
REGISTRY=$(jq -r .registry deployments/testnet.json)

[[ -n "${WASM_DIR:-}" ]] || (cd contracts && stellar contract build --package nfa-attest >/dev/null)
ATTEST=$(stellar contract deploy --network $NET --source $SRC --wasm $WASM/nfa_attest.wasm --alias nfa-attest \
  -- --verifier "$VERIFIER" --registry "$REGISTRY")
jq --arg a "$ATTEST" '.attest = $a' deployments/testnet.json > deployments/testnet.json.tmp && mv deployments/testnet.json.tmp deployments/testnet.json
pnpm --silent --filter @nofakealert/scripts multisig call "$VERIFIER" set_consumer \
  "{\"consumer\":\"$ATTEST\",\"allowed\":true}" "${SIGNERS:-0,1}"
echo "nfa-attest: $ATTEST (consumer on $VERIFIER)"
