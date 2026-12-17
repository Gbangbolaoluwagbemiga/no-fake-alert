#!/usr/bin/env bash
# Deploys a tagged release to testnet from the wasm GitHub Actions built and attested
# (.github/workflows/release-contracts.yml), never from a local build, so every deployed
# contract's wasm hash can be traced to this repository at that tag.
#
#   scripts/deploy-release.sh v0.4.1      # then follow the printed execute_* commands after the timelock
#
# Each artifact's attestation is checked with `gh attestation verify` before anything is deployed.
set -euo pipefail
cd "$(dirname "$0")/.."
TAG=${1:?usage: deploy-release.sh <tag>}
REPO=Gbangbolaoluwagbemiga/no-fake-alert
DIR=$(mktemp -d)
gh release download "$TAG" --repo "$REPO" --pattern '*.wasm' --pattern SHA256SUMS --dir "$DIR" --clobber
(cd "$DIR" && sha256sum -c SHA256SUMS 2>/dev/null || shasum -a 256 -c SHA256SUMS)
for c in nfa_registry nfa_verifier nfa_escrow nfa_arbitration nfa_match_fund; do
  gh attestation verify "$DIR/$c.wasm" --repo "$REPO" >/dev/null
  # The wasm says where it was built from; refuse anything else.
  stellar contract info meta --wasm "$DIR/$c.wasm" | grep -q "source_ref: $TAG" || { echo "$c.wasm is not from $TAG"; exit 1; }
  echo "$c: $(shasum -a 256 "$DIR/$c.wasm" | cut -c1-64) (attested, $TAG)"
done
export WASM_DIR=$DIR
DEPLOY_VERIFIER=1 bash scripts/deploy-testnet.sh
bash scripts/deploy-match-fund.sh
jq --arg t "$TAG" '.release = $t' deployments/testnet.json > deployments/t.tmp && mv deployments/t.tmp deployments/testnet.json
