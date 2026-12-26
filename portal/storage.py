"""Explicit storage backends; the web process receives only the publication container."""

import json
import os
from pathlib import Path
import tempfile
from urllib.parse import urlsplit

from portal.database import encoded
from portal.postgres import PostgresPublication


class LocalPublication:
    def __init__(self, folder: Path):
        self.folder = folder

    def read(self) -> dict | None:
        path = self.folder / "finance.json"
        if not path.exists():
            return None
        return json.loads(path.read_text())

    def write(self, report: dict) -> None:
        """Writes finance.json; a `review` key is split out into review.json first."""
        report = dict(report)
        review = report.pop("review", None)
        if review is not None:
            self._write("review.json", review)
        self._write("finance.json", report)

    def read_review(self) -> dict | None:
        path = self.folder / "review.json"
        return json.loads(path.read_text()) if path.exists() else None

    def read_focus(self) -> dict | None:
        path = self.folder / "focus.json"
        return json.loads(path.read_text()) if path.exists() else None

    def write_focus(self, state: dict) -> None:
        self._write("focus.json", state)

    def read_life(self) -> dict | None:
        path = self.folder / "life.json"
        return json.loads(path.read_text()) if path.exists() else None

    def write_life(self, state: dict) -> None:
        self._write("life.json", state)

    def read_link(self) -> dict | None:
        path = self.folder / "link.json"
        return json.loads(path.read_text()) if path.exists() else None

    def write_link(self, status: dict) -> None:
        self._write("link.json", status)

    def _write(self, name: str, value: dict) -> None:
        self.folder.mkdir(parents=True, exist_ok=True, mode=0o700)
        path = self.folder / name
        temporary = None
        try:
            with tempfile.NamedTemporaryFile(mode="w", dir=self.folder, delete=False) as handle:
                temporary = Path(handle.name)
                os.fchmod(handle.fileno(), 0o600)
                handle.write(encoded(value))
            os.replace(temporary, path)
        finally:
            if temporary and temporary.exists():
                temporary.unlink()


def azure_url(value: str, suffix: str) -> str:
    parsed = urlsplit(value)
    if (parsed.scheme != "https" or not parsed.hostname or not parsed.hostname.endswith(suffix)
            or parsed.netloc != parsed.hostname or parsed.path not in ("", "/") or parsed.query or parsed.fragment):
        raise ValueError("Expected a public Azure service HTTPS endpoint, without credentials")
    return value.rstrip("/")


def credential():
    from azure.identity import ManagedIdentityCredential
    client_id = os.environ.get("AZURE_CLIENT_ID")
    if not client_id:
        raise ValueError("A dedicated managed identity client ID is required")
    return ManagedIdentityCredential(client_id=client_id)


class AzurePublication:
    def __init__(self):
        from azure.storage.blob import BlobServiceClient
        service = BlobServiceClient(azure_url(os.environ["ATLAS_STORAGE_URL"], ".blob.core.windows.net"),
                                    credential=credential())
        self.blob = service.get_blob_client("published", "finance.json")
        self.review = service.get_blob_client("published", "review.json")
        self.focus = service.get_blob_client("published", "focus.json")
        self.life = service.get_blob_client("published", "life.json")

    def read(self) -> dict | None:
        from azure.core.exceptions import ResourceNotFoundError
        try:
            return json.loads(self.blob.download_blob().readall())
        except ResourceNotFoundError:
            return None

    def write(self, report: dict):
        from azure.storage.blob import ContentSettings
        report = dict(report)
        review = report.pop("review", None)
        settings = ContentSettings(content_type="application/json", cache_control="no-store")
        if review is not None:
            self.review.upload_blob(encoded(review), overwrite=True, content_settings=settings)
        self.blob.upload_blob(encoded(report), overwrite=True, content_settings=settings)

    def read_review(self) -> dict | None:
        from azure.core.exceptions import ResourceNotFoundError
        try:
            return json.loads(self.review.download_blob().readall())
        except ResourceNotFoundError:
            return None

    def read_focus(self) -> dict | None:
        from azure.core.exceptions import ResourceNotFoundError
        try:
            return json.loads(self.focus.download_blob().readall())
        except ResourceNotFoundError:
            return None

    def write_focus(self, state: dict) -> None:
        from azure.storage.blob import ContentSettings
        settings = ContentSettings(content_type="application/json", cache_control="no-store")
        self.focus.upload_blob(encoded(state), overwrite=True, content_settings=settings)

    def read_life(self) -> dict | None:
        from azure.core.exceptions import ResourceNotFoundError
        try:
            return json.loads(self.life.download_blob().readall())
        except ResourceNotFoundError:
            return None

    def write_life(self, state: dict) -> None:
        from azure.storage.blob import ContentSettings
        settings = ContentSettings(content_type="application/json", cache_control="no-store")
        self.life.upload_blob(encoded(state), overwrite=True, content_settings=settings)
