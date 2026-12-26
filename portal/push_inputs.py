"""Explicit upload of locally derived inputs (snapshot baseline, mapping, manifest) to the hosted database."""

import argparse
from pathlib import Path

from azure.identity import AzureCliCredential
from azure.storage.blob import BlobServiceClient

from portal.finance import seed_inputs
from portal.storage import azure_url
from portal.worker import Checkpoint
from plaid_sync import DEFAULT_ROOT


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--private-root", type=Path, default=DEFAULT_ROOT)
    parser.add_argument("--tenant-id", required=True)
    parser.add_argument("--storage-url", required=True)
    parser.add_argument("--approve-private-upload", action="store_true", required=True)
    args = parser.parse_args()
    inputs = seed_inputs(args.private_root.absolute())
    storage = BlobServiceClient(azure_url(args.storage_url, ".blob.core.windows.net"),
                                credential=AzureCliCredential(tenant_id=args.tenant_id))
    # Waits for an in-progress hourly sync; the next sync republishes with the new inputs.
    checkpoint = Checkpoint(storage.get_blob_client("finance-state", "finance.sqlite"), wait_seconds=600)
    with checkpoint as db:
        db.put_inputs(inputs)
        checkpoint.commit()
    print(f"Inputs uploaded (snapshot {inputs['baseline']['snapshot']['date']}). Run the finance job to republish.")


if __name__ == "__main__":
    main()
