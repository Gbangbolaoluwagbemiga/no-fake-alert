#!/usr/bin/env bash
# Deploys a tagged release to testnet from the wasm GitHub Actions built and attested
# (.github/workflows/release-contracts.yml), never from a local build, so every deployed
# contract's wasm hash can be traced to this repository at that tag.
#
#   scripts/deploy-release.sh v0.4.0      # then follow the printed execute_* commands after the timelock
#
# Each artifact's attestation is checked with `gh attestation verify` before anything is deployed.
set -euo pipefail
cd "$(dirname "$0")/.."
TAG=${1:?usage: deploy-release.sh <tag>}
REPO=Gbangbolaoluwagbemiga/no-fake-alert
DIR=$(mktemp -d)
for pkg in nfa-registry nfa-verifier nfa-escrow nfa-arbitration nfa-match-fund; do
  REL=$(gh release list --repo "$REPO" --limit 100 --json tagName -q ".[].tagName" | grep -E "^${TAG}_contracts_${pkg}(_|$)" | head -1)
  [[ -n "$REL" ]] || { echo "no release for $pkg at $TAG"; exit 1; }
  gh release download "$REL" --repo "$REPO" --pattern '*.wasm' --dir "$DIR/$pkg" --clobber
  WASM_FILE=$(ls "$DIR/$pkg"/*.wasm)
  gh attestation verify "$WASM_FILE" --repo "$REPO" >/dev/null
  cp "$WASM_FILE" "$DIR/${pkg//-/_}.wasm"
  echo "$pkg: $(shasum -a 256 "$DIR/${pkg//-/_}.wasm" | cut -c1-64) (attested, release $REL)"
done
export WASM_DIR=$DIR
DEPLOY_VERIFIER=1 bash scripts/deploy-testnet.sh
bash scripts/deploy-match-fund.sh
jq --arg t "$TAG" '.release = $t' deployments/testnet.json > deployments/t.tmp && mv deployments/t.tmp deployments/testnet.json
