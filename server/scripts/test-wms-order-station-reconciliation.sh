#!/usr/bin/env bash
# Synthetic, source-only evidence checks. No DATABASE_URL, migration runner,
# provider, payment, parcel or warehouse write is used.
set -euo pipefail
cd "$(dirname "$0")/.."
node --test scripts/wmsOrderStationReconciliation.test.cjs
