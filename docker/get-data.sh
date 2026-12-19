#!/bin/bash
# Download the 17 CrunchCo CSV files of the contest at one fixed commit and check them.
# usage: get-data.sh <commit> <sha256 of all files together, in name order> <folder>
set -euo pipefail
commit=$1 expected=$2 folder=$3
mkdir -p "$folder"
for name in BOM carriers customers demandPlan inventoryThresholds locations productInventory products purchaseOrderLines \
            purchaseOrders salesOrderLines salesOrders salesShipmentLines salesShipments suppliers supplyShipmentLines supplyShipments; do
  curl -fsSL --retry 5 --retry-all-errors -o "$folder/$name.csv" \
    "https://raw.githubusercontent.com/isc-chlangle/sc-developer-contest-setup/$commit/dataset/$name.csv" &
done
wait
actual=$(cd "$folder" && LC_ALL=C cat $(LC_ALL=C ls *.csv) | sha256sum | cut -d' ' -f1)
if [ "$actual" != "$expected" ]; then
  echo "The dataset is incomplete or has changed (sha256 $actual, expected $expected)." >&2
  exit 1
fi
echo "CrunchCo snapshot: $(ls "$folder"/*.csv | wc -l) files, checksum ok"
