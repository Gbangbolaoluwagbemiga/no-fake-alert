#!/usr/bin/env bash
# Copies the compiled TESTBANK circuit and TestBank's public key into the web app, where the
# in-browser prover loads them. CI runs this after `nargo compile` and fails if git sees a diff,
# so the browser always proves against the same circuit the on-chain verifier knows.
set -euo pipefail
cd "$(dirname "$0")/.."
jq -c "del(.debug_symbols, .file_map)" circuits/target/testbank_credit.json > apps/web/public/circuits/testbank_credit.json
cp fixtures/testbank/keys/nfa2026.public.pem apps/web/public/circuits/testbank-nfa2026.pem
jq -c "del(.debug_symbols, .file_map)" circuits/target/testbank_debit.json > apps/web/public/circuits/testbank_debit.json
