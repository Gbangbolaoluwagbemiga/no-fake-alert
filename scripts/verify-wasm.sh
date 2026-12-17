#!/usr/bin/env bash
# Rebuilds the contracts at a tag with the release toolchain and compares each wasm hash with
# the one deployed on testnet. Same hash = the deployed code is exactly this source.
#
#   scripts/verify-wasm.sh v0.4.2
#
# Needs rustup (installs toolchain 1.97.1 + wasm32v1-none) and stellar-cli 30.0.1.
set -euo pipefail
cd "$(dirname "$0")/.."
TAG=${1:?usage: verify-wasm.sh <tag>}
WORK=$(mktemp -d)
git worktree add --detach "$WORK/src" "$TAG" >/dev/null
trap 'git worktree remove --force "$WORK/src" >/dev/null 2>&1 || true' EXIT
rustup toolchain install 1.97.1 --profile minimal >/dev/null
rustup target add wasm32v1-none --toolchain 1.97.1 >/dev/null
REPO=$(git remote get-url origin | sed -E 's#.*github.com[:/]##; s#\.git$##')
(cd "$WORK/src/contracts" && for pkg in nfa-registry nfa-verifier nfa-escrow nfa-arbitration nfa-match-fund; do
  RUSTUP_TOOLCHAIN=1.97.1 stellar contract build --package "$pkg" --out-dir "$WORK/out" \
    --meta source_repo=github:$REPO --meta source_ref=$TAG --meta home_domain=no-fake-alert.vercel.app >/dev/null
done)
fail=0
for c in registry verifier escrow arbitration match_fund; do
  key=$([[ $c == match_fund ]] && echo match_fund || echo $c)
  id=$(jq -r ".$key" deployments/testnet.json)
  local_hash=$(shasum -a 256 "$WORK/out/nfa_$c.wasm" | cut -c1-64)
  chain_hash=$(stellar contract fetch --network testnet --id "$id" -o "$WORK/chain_$c.wasm" >/dev/null && shasum -a 256 "$WORK/chain_$c.wasm" | cut -c1-64)
  if [[ "$local_hash" == "$chain_hash" ]]; then echo "OK   nfa_$c $id $local_hash"; else echo "DIFF nfa_$c $id rebuilt $local_hash, on-chain $chain_hash"; fail=1; fi
done
exit $fail
