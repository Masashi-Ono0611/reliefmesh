#!/bin/sh
# First run: create + fund Testnet wallets and RLUSD (persisted in the data volume). Then serve.
set -e
mkdir -p "$DATA_DIR"
node scripts/setup-wallets.mjs
node scripts/acquire-rlusd.mjs "${DONOR_RLUSD:-60}"
exec node server.mjs
