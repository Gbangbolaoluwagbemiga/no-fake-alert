#!/usr/bin/env bash
# Deploys nfa-attest (proof of naira payment for any P2P platform) against the live verifier
# and registry. Then the 2-of-3 governance multisig (the verifier's admin since release v4)
# allowlists it as a nullifier consumer: an alert that verified a platform order can never
# also release an escrow deal or settle a match-fund pledge, and vice versa.
#
#   scripts/deploy-attest.sh v0.5.0   # from the wasm GitHub Actions built and attested at that tag
#   scripts/deploy-attest.sh          # local build (development only; not covered by a release)
#
# With a tag, the wasm's build-provenance attestation and source_ref meta are checked before
# anything is deployed, and the attest contract it replaces loses its consumer right.
# Uses the nfa-deployer identity by alias only. The contract has no admin.
set -euo pipefail
cd "$(dirname "$0")/.."

NET=testnet
SRC=nfa-deployer
TAG=${1:-}
REPO=Gbangbolaoluwagbemiga/no-fake-alert
VERIFIER=$(jq -r .verifier deployments/testnet.json)
REGISTRY=$(jq -r .registry deployments/testnet.json)
OLD=$(jq -r '.attest // empty' deployments/testnet.json)

if [[ -n "$TAG" ]]; then
  WASM=$(mktemp -d)
  gh release download "$TAG" --repo "$REPO" --pattern nfa_attest.wasm --pattern SHA256SUMS --dir "$WASM" --clobber
  (cd "$WASM" && grep ' nfa_attest.wasm$' SHA256SUMS | (sha256sum -c - 2>/dev/null || shasum -a 256 -c -))
  gh attestation verify "$WASM/nfa_attest.wasm" --repo "$REPO" >/dev/null || { echo "nfa_attest.wasm at $TAG has no valid attestation"; exit 1; }
  stellar contract info meta --wasm "$WASM/nfa_attest.wasm" | grep -q "source_ref: $TAG" || { echo "nfa_attest.wasm is not from $TAG"; exit 1; }
  echo "nfa_attest.wasm $(shasum -a 256 "$WASM/nfa_attest.wasm" | cut -c1-64) (attested, built by the release workflow at $TAG)"
else
  WASM=${WASM_DIR:-contracts/target/wasm32v1-none/release}
  [[ -n "${WASM_DIR:-}" ]] || (cd contracts && stellar contract build --package nfa-attest >/dev/null)
fi

ATTEST=$(stellar contract deploy --network $NET --source $SRC --wasm "$WASM/nfa_attest.wasm" --alias nfa-attest \
  -- --verifier "$VERIFIER" --registry "$REGISTRY")
jq --arg a "$ATTEST" '.attest = $a' deployments/testnet.json > deployments/testnet.json.tmp && mv deployments/testnet.json.tmp deployments/testnet.json
[[ -z "$TAG" ]] || { jq --arg t "$TAG" '.releases.attest = $t' deployments/testnet.json > deployments/testnet.json.tmp && mv deployments/testnet.json.tmp deployments/testnet.json; }
pnpm --silent --filter @nofakealert/scripts multisig call "$VERIFIER" set_consumer \
  "{\"consumer\":\"$ATTEST\",\"allowed\":true}" "${SIGNERS:-0,1}"
if [[ -n "$OLD" && "$OLD" != "$ATTEST" ]]; then
  pnpm --silent --filter @nofakealert/scripts multisig call "$VERIFIER" set_consumer \
    "{\"consumer\":\"$OLD\",\"allowed\":false}" "${SIGNERS:-0,1}"
  echo "revoked the previous attest contract $OLD as a consumer"
fi
echo "nfa-attest: $ATTEST (consumer on $VERIFIER)"
