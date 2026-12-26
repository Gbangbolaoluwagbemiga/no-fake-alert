#!/usr/bin/env bash
# Redeploys nfa-escrow and nfa-arbitration from a tagged release against the live verifier and
# registry, which keep their bank keys and circuits (release v0.6.0, D-042: debit proofs from
# the payer's own bank). The new escrow copies the parameters of the one it replaces, read from
# chain; the new arbitration copies its windows and arbiters. Then the 2-of-3 governance
# multisig takes over both admins, allowlists the new escrow as a nullifier consumer on the
# verifier and revokes the old one.
#
#   scripts/deploy-escrow.sh v0.7.0
#
# Each wasm's build-provenance attestation and source_ref meta are checked before anything is
# deployed. Uses the nfa-deployer identity by alias only. Ads, deals and reputation live in the
# old escrow and stay there; ads are created again on the new one (scripts/cloud-desk.ts, the
# API's desk, scripts/real-deal.ts).
set -euo pipefail
cd "$(dirname "$0")/.."

NET=testnet
SRC=nfa-deployer
TAG=${1:?usage: deploy-escrow.sh <tag>}
REPO=Gbangbolaoluwagbemiga/no-fake-alert
VERIFIER=$(jq -r .verifier deployments/testnet.json)
OLD_ESCROW=$(jq -r .escrow deployments/testnet.json)
OLD_ARB=$(jq -r .arbitration deployments/testnet.json)
ADMIN=$(stellar keys address $SRC)
view() { stellar contract invoke --network $NET --source $SRC --send=no --id "$1" -- "${@:2}"; }
invoke() { stellar contract invoke --network $NET --source $SRC --id "$1" -- "${@:2}"; }

WASM=$(mktemp -d)
gh release download "$TAG" --repo "$REPO" --pattern nfa_escrow.wasm --pattern nfa_arbitration.wasm --pattern SHA256SUMS --dir "$WASM" --clobber
for c in nfa_escrow nfa_arbitration; do
  (cd "$WASM" && grep " $c.wasm\$" SHA256SUMS | (sha256sum -c - 2>/dev/null || shasum -a 256 -c -))
  STATUS=attested
  if ! gh attestation verify "$WASM/$c.wasm" --repo "$REPO" >/dev/null 2>&1; then
    [[ "${ALLOW_UNATTESTED:-0}" == 1 ]] || { echo "$c.wasm at $TAG has no valid attestation"; exit 1; }
    STATUS="NOT attested"
  fi
  stellar contract info meta --wasm "$WASM/$c.wasm" | grep -q "source_ref: $TAG" || { echo "$c.wasm is not from $TAG"; exit 1; }
  echo "$c.wasm $(shasum -a 256 "$WASM/$c.wasm" | cut -c1-64) ($STATUS, built by the release workflow at $TAG)"
done

# Same parameters as the live escrow, plus refund_grace (new in v0.7.0; REFUND_GRACE seconds,
# default 1 hour) if the old one has none; the deployer is admin only until governance takes over.
ESCROW_CONFIG=$(view "$OLD_ESCROW" config | jq -c --arg admin "$ADMIN" --argjson grace "${REFUND_GRACE:-3600}" \
  '.admin = $admin | .arbitration = null | .refund_grace //= $grace')
ESCROW=$(stellar contract deploy --network $NET --source $SRC --wasm "$WASM/nfa_escrow.wasm" --alias nfa-escrow \
  -- --config "$ESCROW_CONFIG")
ARB_CONFIG=$(view "$OLD_ARB" config | jq -c --arg admin "$ADMIN" --arg esc "$ESCROW" '.admin = $admin | .escrow = $esc')
ARBITRATION=$(stellar contract deploy --network $NET --source $SRC --wasm "$WASM/nfa_arbitration.wasm" --alias nfa-arbitration \
  -- --config "$ARB_CONFIG")
for a in $(view "$OLD_ARB" arbiters | jq -r '.[]'); do
  invoke "$ARBITRATION" add_arbiter --arbiter "$a" >/dev/null
done
invoke "$ESCROW" set_config --new_config "$(jq -c --arg arb "$ARBITRATION" '.arbitration = $arb' <<<"$ESCROW_CONFIG")" >/dev/null

jq --arg e "$ESCROW" --arg a "$ARBITRATION" --arg t "$TAG" \
  '.previous_escrow = .escrow | .escrow = $e | .arbitration = $a | .releases.escrow = $t | .releases.arbitration = $t' \
  deployments/testnet.json > deployments/testnet.json.tmp && mv deployments/testnet.json.tmp deployments/testnet.json

pnpm --silent --filter @nofakealert/scripts multisig transfer escrow,arbitration
pnpm --silent --filter @nofakealert/scripts multisig call "$VERIFIER" set_consumer \
  "{\"consumer\":\"$ESCROW\",\"allowed\":true}" "${SIGNERS:-0,1}"
pnpm --silent --filter @nofakealert/scripts multisig call "$VERIFIER" set_consumer \
  "{\"consumer\":\"$OLD_ESCROW\",\"allowed\":false}" "${SIGNERS:-0,1}"
echo "nfa-escrow: $ESCROW (consumer on $VERIFIER; $OLD_ESCROW revoked)"
echo "nfa-arbitration: $ARBITRATION"
