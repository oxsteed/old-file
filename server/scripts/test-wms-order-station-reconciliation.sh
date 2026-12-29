#!/usr/bin/env bash
# Separate socket-only databases for the marketplace and downstream cases.
# Only synthetic WMS fixtures and static sale and parcel views are used.
set -euo pipefail
cd "$(dirname "$0")/../.."
bash scripts/test-wms-foundation.sh --merchant
bash scripts/test-wms-foundation.sh --downstream
