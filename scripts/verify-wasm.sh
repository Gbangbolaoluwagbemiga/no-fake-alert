#!/usr/bin/env bash
# Rebuilds the contracts with the release toolchain and compares each wasm hash with the one
# deployed on testnet. Same hash = the deployed code is exactly this source.
#
#   scripts/verify-wasm.sh            # each contract at the tag it was deployed from (deployments/testnet.json)
#   scripts/verify-wasm.sh v0.5.0     # every contract at one tag
#
# A tag is stamped into each wasm (source_ref meta), so a contract is only byte-identical to a
# rebuild of the tag it was deployed from. Contracts not redeployed in a later release keep
# their earlier tag in `releases`.
#
# Run it on Linux x86_64, like CI: on macOS arm64, nfa-attest rebuilds with a different function
# order (D-031); check it there with `gh attestation verify` instead.
#
# Needs rustup (installs toolchain 1.97.1 + wasm32v1-none) and stellar-cli 30.0.1.
set -euo pipefail
cd "$(dirname "$0")/.."
ONLY_TAG=${1:-}
CONTRACTS=(registry verifier escrow arbitration match_fund attest)
WORK=$(mktemp -d)
rustup toolchain install 1.97.1 --profile minimal >/dev/null
rustup target add wasm32v1-none --toolchain 1.97.1 >/dev/null
REPO=$(git remote get-url origin | sed -E 's#.*github.com[:/]##; s#\.git$##')

tag_of() { [[ -n "$ONLY_TAG" ]] && echo "$ONLY_TAG" || jq -r --arg c "$1" '.releases[$c] // .release' deployments/testnet.json; }

built=()
cleanup() { for t in "${built[@]:-}"; do [[ -n "$t" ]] && git worktree remove --force "$WORK/src-$t" >/dev/null 2>&1 || true; done; }
trap cleanup EXIT

fail=0
for c in "${CONTRACTS[@]}"; do
  tag=$(tag_of "$c")
  pkg="nfa-${c//_/-}"
  if [[ ! -d "$WORK/src-$tag" ]]; then git worktree add --detach "$WORK/src-$tag" "$tag" >/dev/null; built+=("$tag"); fi
  if [[ ! -d "$WORK/src-$tag/contracts/$pkg" ]]; then echo "SKIP nfa_$c: not in $tag"; fail=1; continue; fi
  (cd "$WORK/src-$tag/contracts" && RUSTUP_TOOLCHAIN=1.97.1 stellar contract build --package "$pkg" --out-dir "$WORK/out-$tag" \
    --meta source_repo=github:$REPO --meta source_ref=$tag --meta home_domain=no-fake-alert.vercel.app >/dev/null)
  id=$(jq -r ".$c" deployments/testnet.json)
  local_hash=$(shasum -a 256 "$WORK/out-$tag/nfa_$c.wasm" | cut -c1-64)
  chain_hash=$(stellar contract fetch --network testnet --id "$id" -o "$WORK/chain_$c.wasm" >/dev/null && shasum -a 256 "$WORK/chain_$c.wasm" | cut -c1-64)
  if [[ "$local_hash" == "$chain_hash" ]]; then echo "OK   nfa_$c @$tag $id $local_hash"; else echo "DIFF nfa_$c @$tag $id rebuilt $local_hash, on-chain $chain_hash"; fail=1; fi
done
exit $fail
