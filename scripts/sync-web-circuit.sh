#!/usr/bin/env bash
# Copies the compiled TESTBANK, GTBank and Opay circuits and the banks' public keys into the web app, where the
# in-browser prover loads them. CI runs this after `nargo compile` and fails if git sees a diff,
# so the browser always proves against the same circuit the on-chain verifier knows.
set -euo pipefail
cd "$(dirname "$0")/.."
jq -c "del(.debug_symbols, .file_map)" circuits/target/testbank_credit.json > apps/web/public/circuits/testbank_credit.json
cp fixtures/testbank/keys/nfa2026.public.pem apps/web/public/circuits/testbank-nfa2026.pem
jq -c "del(.debug_symbols, .file_map)" circuits/target/testbank_debit.json > apps/web/public/circuits/testbank_debit.json
jq -c "del(.debug_symbols, .file_map)" circuits/target/gtbank_credit.json > apps/web/public/circuits/gtbank_credit.json
cp fixtures/banks/gtbank.com-mail4.public.pem apps/web/public/circuits/gtbank-mail4.pem
jq -c "del(.debug_symbols, .file_map)" circuits/target/opay_debit.json > apps/web/public/circuits/opay_debit.json
cp fixtures/banks/opay-nigeria.com-nc2048.public.pem apps/web/public/circuits/opay-nc2048.pem
# Beta banks (docs/BANKS.md): no key file, the page reads the signer's key from the bank's public DNS.
for c in access_credit_1024 access_credit_2048 zenith_credit_1024 zenith_credit_2048; do
  jq -c "del(.debug_symbols, .file_map)" circuits/target/$c.json > apps/web/public/circuits/$c.json
done
