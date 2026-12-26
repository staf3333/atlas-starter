"""One-time, explicitly approved upload of the prepared database and Keychain tokens."""

import argparse
from pathlib import Path
import re

from azure.identity import AzureCliCredential
from azure.keyvault.secrets import SecretClient
from azure.storage.blob import BlobServiceClient

from portal.database import Database
from portal.finance import publish
from portal.storage import azure_url
from analyze import DataError, inside
from plaid_sync import DEFAULT_ROOT, Keychain, locked, read_state


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--private-root", type=Path, default=DEFAULT_ROOT)
    parser.add_argument("--tenant-id", required=True)
    parser.add_argument("--storage-url", required=True)
    parser.add_argument("--vault-url", required=True)
    parser.add_argument("--approve-private-upload", action="store_true", required=True)
    args = parser.parse_args()
    root = args.private_root.absolute()
    # Operator credentials are used only by this explicit migration, never by hosted web/worker processes.
    identity = AzureCliCredential(tenant_id=args.tenant_id)
    storage = BlobServiceClient(azure_url(args.storage_url, ".blob.core.windows.net"), credential=identity)
    vault = SecretClient(azure_url(args.vault_url, ".vault.azure.net"), credential=identity)
    blob = storage.get_blob_client("finance-state", "finance.sqlite")
    if blob.exists():
        parser.error("Hosted database already exists; refusing to overwrite it with local cursors")
    with locked(root):
        database_path = inside(root, "atlas/finance.sqlite")
        if not database_path.exists():
            parser.error("Run python -m portal.prepare locally first")
        db = Database(database_path)
        state = db.state()
        current = read_state(root, "production")
        if set(state["items"]) != set(current["items"]):
            parser.error("Connections changed since preparation; prepare again")
        keychain = Keychain(root, "production")
        if any(not re.fullmatch(r"[a-f0-9]{24}", key) for key in state["items"]):
            raise DataError("Unexpected local connection ID format")
        names = ["client-id", "secret"] + ["item-" + key for key in state["items"]]
        # Resolve everything before uploading; never output secret values.
        values = {name: keychain.get(name) for name in names}
        for name, value in values.items():
            vault.set_secret("plaid-production-" + name, value)
        report = publish(db.inputs(), state)
        with database_path.open("rb") as handle:
            blob.upload_blob(handle, overwrite=False)
        from portal.database import encoded
        storage.get_blob_client("published", "finance.json").upload_blob(encoded(report), overwrite=True)
    print("Approved private migration completed. Local originals and Keychain entries were retained.")


if __name__ == "__main__":
    main()
