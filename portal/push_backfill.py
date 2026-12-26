"""Explicit upload of the locally built net worth backfill into the hosted finance database."""

import argparse
import json
from pathlib import Path

from azure.identity import AzureCliCredential
from azure.storage.blob import BlobServiceClient

from portal.storage import azure_url
from portal.worker import Checkpoint
from analyze import inside
from plaid_sync import DEFAULT_ROOT


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--private-root", type=Path, default=DEFAULT_ROOT)
    parser.add_argument("--tenant-id", required=True)
    parser.add_argument("--storage-url", required=True)
    parser.add_argument("--approve-private-upload", action="store_true", required=True)
    args = parser.parse_args()
    source = inside(args.private_root.absolute(), "atlas/net-worth-backfill.json")
    if not source.exists():
        parser.error("Run finance/net_worth_backfill.py locally first")
    backfill = json.loads(source.read_text())
    if backfill.get("version") != 1 or not backfill.get("points"):
        parser.error("Unexpected backfill format")
    storage = BlobServiceClient(azure_url(args.storage_url, ".blob.core.windows.net"),
                                credential=AzureCliCredential(tenant_id=args.tenant_id))
    # Waits for an in-progress hourly sync; the next sync republishes with the backfill.
    checkpoint = Checkpoint(storage.get_blob_client("finance-state", "finance.sqlite"), wait_seconds=600)
    with checkpoint as db:
        db.put_net_worth_backfill(backfill)
        checkpoint.commit()
    print(f"Net worth backfill uploaded ({len(backfill['points'])} days). Run the finance job to republish.")


if __name__ == "__main__":
    main()
