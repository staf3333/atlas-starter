"""Scheduled cloud finance worker: single writer, Key Vault secrets, private DB checkpoint."""

import base64
import binascii
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
import hashlib
import json
import logging
import os
from pathlib import Path
import re
import sys
import tempfile
import threading
import time
from urllib.parse import urlsplit

from azure.core.exceptions import AzureError, ResourceExistsError, ResourceNotFoundError
from azure.keyvault.secrets import SecretClient
from azure.storage.blob import BlobServiceClient, ContentSettings

from portal import focus as focus_store
from portal import life as life_store
from portal.database import Database, encoded
from portal.finance import publish
from portal.postgres import (
    CheckpointBusyError,
    ConnectionDelta,
    PostgresCheckpoint,
    PostgresError,
    PostgresPublication,
    diff_connection_delta,
    is_postgres_enabled,
    migrate_blob_to_postgres,
    read_postgres_connection,
)
from portal.storage import AzurePublication, azure_url, credential
from analyze import DataError
from plaid_sync import Client, PlaidError, connection_data, sync_item
import user_edits
import activity as owner_activity
from live_data import integrate_state


DEFAULT_SECRET_CACHE_TTL_SECONDS = 600.0


class CachedSecretClient:
    """Thread-safe in-memory TTL cache wrapping Azure Key Vault SecretClient.

    Serializes SDK calls across background threads and never logs secret values.
    """

    def __init__(self, client, ttl_seconds: float = DEFAULT_SECRET_CACHE_TTL_SECONDS, clock=time.monotonic):
        self._client = client
        self._ttl = max(0.0, float(ttl_seconds))
        self._clock = clock
        self._lock = threading.Lock()
        self._cache: dict[str, tuple[float, object]] = {}

    def get_secret(self, name: str):
        with self._lock:
            entry = self._cache.get(name)
            if entry is not None and self._clock() < entry[0]:
                return entry[1]
            try:
                secret = self._client.get_secret(name)
            except BaseException:
                self._cache.pop(name, None)
                raise
            if self._ttl > 0:
                self._cache[name] = (self._clock() + self._ttl, secret)
            return secret

    def set_secret(self, name: str, value: str):
        with self._lock:
            self._cache.pop(name, None)
            return self._client.set_secret(name, value)

    def invalidate(self, name: str | None = None) -> None:
        with self._lock:
            if name is None:
                self._cache.clear()
            else:
                self._cache.pop(name, None)


def invalidate_secrets(secrets, name: str | None = None) -> None:
    invalidate = getattr(secrets, "invalidate", None)
    if callable(invalidate):
        invalidate(name)


def webhook_url(value: str | None = None) -> str | None:
    """Validate optional HTTPS Plaid webhook URL (e.g. https://<host>/finance/webhook)."""
    raw = os.environ.get("ATLAS_WEBHOOK_URL") if value is None else value
    if raw is None or not raw.strip():
        return None
    trimmed = raw.strip()
    parts = urlsplit(trimmed)
    if (
        parts.scheme != "https"
        or not parts.hostname
        or parts.username
        or parts.password
        or parts.query
        or parts.fragment
        or not parts.path.endswith("/finance/webhook")
    ):
        raise ValueError("Invalid ATLAS_WEBHOOK_URL")
    return trimmed


def synchronize(db: Database, client, secrets, connection_keys: set[str] | None = None) -> bool:
    state = db.state()
    all_items = list(state["items"].items())
    if not all_items:
        raise DataError("No Production connections in hosted database")

    if connection_keys is not None:
        items = [(key, item) for key, item in all_items if key in connection_keys]
        if not items:
            logging.warning("Requested sync connection keys not found in hosted database")
            return True
    else:
        items = all_items

    tokens: dict[str, str] = {}
    errors: dict[str, tuple[str, str]] = {}
    for key, _ in items:
        try:
            token = secrets.get_secret("plaid-production-item-" + key).value
            if not token:
                raise DataError("Missing access token in Key Vault")
            tokens[key] = token
        except (DataError, AzureError, KeyError, TypeError, ValueError) as error:
            invalidate_secrets(secrets, "plaid-production-item-" + key)
            attempt = datetime.now(timezone.utc).isoformat(timespec="seconds")
            message = str(error) if isinstance(error, DataError) else type(error).__name__
            errors[key] = (attempt, message)
            logging.error("Connection sync failed: %s", type(error).__name__)

    def _sync_one(key: str, token: str, item: dict) -> tuple[str, dict | None, tuple[str, str] | None]:
        try:
            updated = sync_item(client, token, item)
            connection_data(updated, "production")
            return key, updated, None
        except (DataError, AzureError, KeyError, TypeError, ValueError) as error:
            attempt = datetime.now(timezone.utc).isoformat(timespec="seconds")
            message = str(error) if isinstance(error, DataError) else type(error).__name__
            logging.error("Connection sync failed: %s", type(error).__name__)
            return key, None, (attempt, message)

    updated_items: dict[str, dict] = {}
    if tokens:
        max_workers = min(8, max(1, len(items)))
        with ThreadPoolExecutor(max_workers=max_workers) as pool:
            futures = [
                pool.submit(_sync_one, key, tokens[key], item)
                for key, item in items
                if key in tokens
            ]
            for future in futures:
                key, updated, err = future.result()
                if err is not None:
                    errors[key] = err
                elif updated is not None:
                    updated_items[key] = updated

    success = True
    deltas: dict[str, ConnectionDelta] = {}
    for key, item in items:
        if key in updated_items:
            updated = updated_items[key]
            deltas[key] = diff_connection_delta(item, updated)
            state["items"][key] = updated
        elif key in errors:
            attempt, message = errors[key]
            item["last_attempt"] = attempt
            item["error"] = message
            deltas[key] = ConnectionDelta(item=item, accounts_changed=False)
            success = False

    if hasattr(db, "save_deltas"):
        db.save_deltas(deltas)
    else:
        db.save(state)
    return success


PRODUCTS = {"transactions": ["transactions"], "investments": ["investments"], "liabilities": ["liabilities"]}
LINK_STATUS = "link.json"


def plaid_client(secrets) -> Client:
    client_id = secrets.get_secret("plaid-production-client-id").value
    secret = secrets.get_secret("plaid-production-secret").value
    if not client_id or not secret:
        raise DataError("Missing Production API credentials")
    return Client("production", client_id, secret)


def now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def return_url(value: str | None) -> str | None:
    """Only the https Atlas Connections page (or its tab) may receive the browser back from Plaid."""
    if value is None:
        return None
    parts = urlsplit(value)
    if parts.scheme != "https" or not parts.hostname or parts.fragment or \
            (parts.path, parts.query) not in {("/finance/connections", ""), ("/finance", "tab=connections")}:
        raise ValueError("Invalid return URL")
    return value


def hosted_session(client, payload: dict, report) -> str:
    """Create a Hosted Link session and publish its URL; returns the link token to poll."""
    response = client.call("/link/token/create", **payload)
    url = response["hosted_link_url"]
    parsed = urlsplit(url)
    if parsed.scheme != "https" or parsed.netloc != "secure.plaid.com":
        raise DataError("Plaid returned an unexpected Hosted Link URL")
    report(status="ready", url=url, expires=response.get("expiration"))
    return response["link_token"]


def await_link(client, products: list[str], report, sleep=time.sleep, polls=300, returns_to=None, webhook: str | None = None) -> dict:
    """Create a Hosted Link session, publish its URL, and wait for one institution."""
    hosted = {"completion_redirect_uri": returns_to} if returns_to else {}
    payload = {"user": {"client_user_id": "atlas-owner"}, "client_name": "Atlas Finance",
               "products": products, "country_codes": ["US"], "language": "en", "hosted_link": hosted}
    if "transactions" in products:
        payload["transactions"] = {"days_requested": 730}
    resolved_webhook = webhook_url() if webhook is None else webhook_url(webhook)
    if resolved_webhook:
        payload["webhook"] = resolved_webhook
    token = hosted_session(client, payload, report)
    for _ in range(polls):
        sleep(5)
        for session in client.call("/link/token/get", link_token=token).get("link_sessions", []):
            additions = (session.get("results") or {}).get("item_add_results") or []
            if len(additions) > 1:
                raise DataError("Expected one institution per Hosted Link session")
            if additions:
                return additions[0]
            if session.get("finished_at"):
                raise DataError("Link was closed before an account was connected")
    raise DataError("Link timed out; start a new connection")


def await_reconnect(client, access_token: str, report, sleep=time.sleep, polls=300, returns_to=None) -> None:
    """Re-authorize an existing Item in Link update mode; its access token does not change."""
    # Plaid rejects `products` alongside `access_token` unless a new product is being added.
    payload = {"user": {"client_user_id": "atlas-owner"}, "client_name": "Atlas Finance",
               "country_codes": ["US"], "language": "en", "access_token": access_token,
               "hosted_link": {"completion_redirect_uri": returns_to} if returns_to else {}}
    token = hosted_session(client, payload, report)
    for _ in range(polls):
        sleep(5)
        # Reopening the URL adds a session, so any completed one outweighs an earlier exit.
        outcomes = [reconnect_outcome(session) for session in
                    client.call("/link/token/get", link_token=token).get("link_sessions") or []]
        if "completed" in outcomes:
            return
        if "exited" in outcomes:
            raise DataError("Plaid was closed before the sign-in finished; try Reconnect again")
    raise DataError("Reconnect timed out; try Reconnect again")


def reconnect_outcome(session: dict) -> str | None:
    """Update mode need not return a public token, so a finish without an exit means success."""
    events = {event.get("event_name") for event in session.get("events") or []}
    if (session.get("results") or {}).get("item_add_results") or session.get("on_success") or "HANDOFF" in events:
        return "completed"
    if session.get("exit") or session.get("on_exit") or (session.get("finished_at") and "EXIT" in events):
        return "exited"
    return "completed" if session.get("finished_at") else None


def add_connection(client, secrets, products: list[str], report, sleep=time.sleep, returns_to=None) -> tuple[str, dict]:
    addition = await_link(client, products, report, sleep, returns_to=returns_to)
    report(status="saving", url=None)
    exchanged = client.call("/item/public_token/exchange", public_token=addition["public_token"])
    key = hashlib.sha256(exchanged["item_id"].encode()).hexdigest()[:24]
    secrets.set_secret("plaid-production-item-" + key, exchanged["access_token"])
    institution = (addition.get("institution") or {}).get("name", "Linked institution")
    return key, {"institution": institution, "products": products, "accounts": [],
                 "connected_at": now(), "last_success": None, "error": None}


class Checkpoint:
    """Leased download/upload of the single-writer SQLite checkpoint."""

    def __init__(self, blob, wait_seconds=0, sleep=time.sleep):
        self.blob, self.wait, self.sleep = blob, wait_seconds, sleep

    def __enter__(self) -> Database:
        # Lease the DB blob itself: an expired/stolen lease cannot commit a new checkpoint.
        # An infinite lease deliberately blocks competing jobs after a hard kill until an operator recovers it.
        for attempt in range(max(1, self.wait // 15 + 1)):
            try:
                self.lease = self.blob.acquire_lease(lease_duration=-1)
                break
            except ResourceExistsError:
                if attempt >= self.wait // 15:
                    raise
                self.sleep(15)
        self.folder = tempfile.TemporaryDirectory(prefix="atlas-finance-")
        try:
            self.path = Path(self.folder.name) / "finance.sqlite"
            with self.path.open("xb") as handle:
                os.chmod(self.path, 0o600)
                self.blob.download_blob(lease=self.lease).readinto(handle)
            return Database(self.path)
        except BaseException:
            self.__exit__()
            raise

    def commit(self):
        with self.path.open("rb") as handle:
            self.blob.upload_blob(handle, overwrite=True, lease=self.lease)

    def __exit__(self, *_):
        self.folder.cleanup()
        self.lease.release()


_warm_runtime = None


def set_warm_runtime(runtime) -> None:
    global _warm_runtime
    _warm_runtime = runtime


def focus_services():
    if _warm_runtime is not None:
        return _warm_runtime.focus_services()
    identity = credential()
    blobs = BlobServiceClient(azure_url(os.environ["ATLAS_STORAGE_URL"], ".blob.core.windows.net"),
                              credential=identity)
    return blobs, AzurePublication()


class FocusCheckpoint:
    """Leased JSON checkpoint for single-writer Atlas Focus state."""

    store = focus_store

    def __init__(self, blob, wait_seconds=180, sleep=time.sleep):
        self.blob, self.wait, self.sleep = blob, wait_seconds, sleep
        self.lease = None

    def __enter__(self) -> dict:
        interval = 5
        attempts = max(1, self.wait // interval + 1)
        for attempt in range(attempts):
            try:
                self.lease = self.blob.acquire_lease(lease_duration=60)
                break
            except ResourceNotFoundError:
                try:
                    self.blob.upload_blob(
                        encoded(self.store.empty(now())),
                        overwrite=False,
                        content_settings=ContentSettings(content_type="application/json"),
                    )
                except ResourceExistsError:
                    pass
                continue
            except ResourceExistsError:
                if attempt >= attempts - 1:
                    raise
                self.sleep(interval)
        try:
            raw = self.blob.download_blob(lease=self.lease).readall()
            return json.loads(raw) if raw else self.store.empty(now())
        except BaseException:
            self.__exit__()
            raise

    def commit(self, state: dict) -> None:
        self.blob.upload_blob(
            encoded(state),
            overwrite=True,
            lease=self.lease,
            content_settings=ContentSettings(content_type="application/json"),
        )

    def __exit__(self, *_):
        if self.lease is not None:
            try:
                self.lease.release()
            finally:
                self.lease = None


def run_focus(ops: list[dict]) -> int:
    blobs, publication = focus_services()
    try:
        checkpoint = FocusCheckpoint(blobs.get_blob_client("finance-state", "focus.json"), wait_seconds=180)
        try:
            current = checkpoint.__enter__()
        except ResourceExistsError:
            # Never perform an unleased write to published/focus.json on transient contention;
            # clients keep ops queued in localStorage and can retry safely.
            print("Focus checkpoint busy; skipping unleased publication write.", flush=True)
            return 1
        try:
            updated, ok = focus_store.apply_ops(current, ops, now())
            checkpoint.commit(updated)
            publication.write_focus(updated)
        finally:
            checkpoint.__exit__()
        print("Focus checkpoint and publication saved.", flush=True)
        return 0 if ok else 1
    except (AzureError, OSError, ValueError, KeyError, TypeError) as error:
        logging.error("Focus job failed: %s", type(error).__name__)
        raise


class LifeCheckpoint(FocusCheckpoint):
    """Same lease protocol for Atlas Life, on its own blob."""

    store = life_store


def run_life(ops: list[dict]) -> int:
    blobs, publication = focus_services()
    try:
        checkpoint = LifeCheckpoint(blobs.get_blob_client("finance-state", "life-state.json"), wait_seconds=180)
        try:
            current = checkpoint.__enter__()
        except ResourceExistsError:
            # As with Focus: never publish without the lease; clients keep ops queued and retry.
            print("Life checkpoint busy; skipping unleased publication write.", flush=True)
            return 1
        try:
            updated, ok = life_store.apply_ops(current, ops, now())
            checkpoint.commit(updated)
            publication.write_life(updated)
        finally:
            checkpoint.__exit__()
        print("Life checkpoint and publication saved.", flush=True)
        return 0 if ok else 1
    except (AzureError, OSError, ValueError, KeyError, TypeError) as error:
        logging.error("Life job failed: %s", type(error).__name__)
        raise


def services():
    if _warm_runtime is not None:
        return _warm_runtime.services()
    identity = credential()
    if is_postgres_enabled():
        storage_url = os.environ.get("ATLAS_STORAGE_URL")
        blobs = BlobServiceClient(azure_url(storage_url, ".blob.core.windows.net"), credential=identity) if storage_url else None
        publication = PostgresPublication(os.environ["DATABASE_URL"])
    else:
        blobs = BlobServiceClient(azure_url(os.environ["ATLAS_STORAGE_URL"], ".blob.core.windows.net"),
                                  credential=identity)
        publication = AzurePublication()
    secrets = SecretClient(azure_url(os.environ["ATLAS_VAULT_URL"], ".vault.azure.net"), credential=identity)
    return blobs, secrets, publication


def finance_checkpoint(blobs, wait_seconds: int = 0):
    if is_postgres_enabled():
        migrator = None
        if blobs is not None:
            blob = blobs.get_blob_client("finance-state", "finance.sqlite")
            migrator = lambda pg_db: migrate_blob_to_postgres(blob, pg_db)
        connect = _warm_runtime.postgres_connect if _warm_runtime is not None else None
        return PostgresCheckpoint(os.environ["DATABASE_URL"], wait_seconds=wait_seconds, connect=connect, migrator=migrator)
    return Checkpoint(blobs.get_blob_client("finance-state", "finance.sqlite"), wait_seconds=wait_seconds)


def mark_failed(publication, error, action=None):
    previous = publication.read()
    if previous:
        previous["job_error"] = type(error).__name__
        if action and action.get("request_id"):
            review = publication.read_review()
            if review is None:
                publication.write(previous)
                return
            previous["review"] = review
            activity = review.setdefault("activity", {})
            if action["request_id"] not in activity.get("receipts", []):
                activity["failures"] = (activity.get("failures", []) + [{
                    "request_id": action["request_id"],
                    "error": "Could not confirm this change. Refresh before retrying."}])[-50:]
        publication.write(previous)


def decode_changes(payload: str) -> list[dict]:
    """Category edits arrive as one base64url JSON argument from the owner-only portal."""
    if not isinstance(payload, str) or len(payload) > 60000:
        raise DataError("Category edit payload is too large")
    try:
        raw = base64.urlsafe_b64decode(payload + "=" * (-len(payload) % 4))
        return user_edits.validate_changes(json.loads(raw))
    except (binascii.Error, UnicodeDecodeError, json.JSONDecodeError) as error:
        raise DataError("Unreadable category edit payload") from error


def run(changes: list[dict] | None = None, action: dict | None = None, request_id: str | None = None,
        plan: dict | None = None, manual_balance: dict | None = None, connection_keys: set[str] | None = None):
    request = action or plan or manual_balance or ({"request_id": request_id} if request_id else None)
    has_mutation = changes is not None or action is not None or plan is not None or manual_balance is not None
    blobs, secrets, publication = services()
    try:
        # Owner-requested edits wait for a busy checkpoint; the hourly run simply skips.
        checkpoint = finance_checkpoint(blobs, wait_seconds=600 if changes or action or plan or manual_balance else 0)
        try:
            db = checkpoint.__enter__()
        except (ResourceExistsError, CheckpointBusyError):
            # Another writer (e.g. a new connection) holds the checkpoint; the next hour retries.
            print("Finance checkpoint busy; skipping this run.", flush=True)
            if request:
                mark_failed(publication, DataError("Finance checkpoint busy"), request)
            return 1 if changes or action or plan or manual_balance else 0
        try:
            activity = db.activity() or owner_activity.empty()
            manual_balances = db.manual_balances()
            classification_ok = True
            if changes and (not request_id or request_id not in activity.get("receipts", [])):
                try:
                    db.put_edits(user_edits.merge(db.edits(), changes, now()))
                except DataError as error:
                    logging.error("Category change rejected: %s", str(error))
                    if not request_id:
                        raise
                    activity["failures"] = (activity.get("failures", []) + [{
                        "request_id": request_id, "error": str(error)}])[-50:]
                    classification_ok = False
            if has_mutation:
                success = classification_ok
            elif connection_keys is not None:
                success = synchronize(db, plaid_client(secrets), secrets, connection_keys=connection_keys)
            else:
                success = synchronize(db, plaid_client(secrets), secrets)
            if plan and plan["request_id"] not in activity.get("receipts", []):
                from portal import finance_plan
                try:
                    confirmed = finance_plan.validate(plan)
                    inputs = db.inputs()
                    inputs["cash_plan"] = confirmed
                    publish(inputs, db.state(), db.edits(), db.net_worth_history(), db.net_worth_backfill(), activity, manual_balances)
                    db.put_inputs(inputs)
                    activity["receipts"] = (activity.get("receipts", []) + [plan["request_id"]])[-50:]
                    activity["failures"] = [failure for failure in activity.get("failures", []) if failure["request_id"] != plan["request_id"]]
                except DataError as error:
                    logging.error("Cash plan rejected: %s", str(error))
                    activity["failures"] = (activity.get("failures", []) + [{
                        "request_id": plan["request_id"], "error": str(error)}])[-50:]
                    success = False
            if manual_balance and manual_balance["request_id"] not in activity.get("receipts", []):
                from portal import manual_balances as manual_store
                try:
                    inputs, state = db.inputs(), db.state()
                    confirmed = manual_store.validate_target(
                        manual_balance, inputs["baseline"]["snapshot"], inputs["mapping"], state)
                    updated = manual_store.merge(manual_balances, confirmed, now())
                    publish(inputs, state, db.edits(), db.net_worth_history(), db.net_worth_backfill(), activity, updated)
                    db.put_manual_balances(updated)
                    manual_balances = updated
                    activity["receipts"] = (activity.get("receipts", []) + [confirmed["request_id"]])[-50:]
                    activity["failures"] = [failure for failure in activity.get("failures", [])
                                            if failure["request_id"] != confirmed["request_id"]]
                except DataError as error:
                    logging.error("Manual balance rejected: %s", str(error))
                    activity["failures"] = (activity.get("failures", []) + [{
                        "request_id": manual_balance["request_id"], "error": str(error)}])[-50:]
                    success = False
            if changes and request_id and classification_ok and request_id not in activity.get("receipts", []):
                activity["receipts"] = (activity.get("receipts", []) + [request_id])[-50:]
                activity["failures"] = [f for f in activity.get("failures", []) if f["request_id"] != request_id]
            if action:
                inputs, state = db.inputs(), db.state()
                baseline = inputs["baseline"]
                _, _, rows, _ = integrate_state(state, inputs["mapping"], baseline["snapshot"], baseline["spending"],
                    baseline["transactions"], inputs["manifest"], datetime.now(timezone.utc), db.edits(), manual_balances)
                activity = owner_activity.reconcile(activity, rows, owner_activity.aliases(state))
                accounts = {f'{e["provider"]} / {e["ledger_account"]}' for e in inputs["mapping"]["accounts"]
                            if e.get("ledger_account")}
                try:
                    activity = owner_activity.apply_action(activity, action, rows, accounts, owner_activity.aliases(state))
                    # Validate projections before persisting the requested mutation.
                    publish(db.inputs(), state, db.edits(), db.net_worth_history(), db.net_worth_backfill(), activity, manual_balances)
                except DataError as error:
                    logging.error("Activity action rejected: %s", str(error))
                    activity = db.activity() or owner_activity.empty()
                    activity["failures"] = (activity.get("failures", []) + [{
                        "request_id": action.get("request_id", ""), "error": str(error)}])[-50:]
                    success = False
            report = publish(db.inputs(), db.state(), db.edits(), db.net_worth_history(), db.net_worth_backfill(), activity, manual_balances)
            db.put_activity(activity)
            db.put_net_worth_history(report.pop("net_worth_history"))
            checkpoint.commit()
            publication.write(report)
        finally:
            checkpoint.__exit__()
        print("Finance checkpoint and publication saved.", flush=True)
        return 0 if success else 1
    except (DataError, AzureError, PostgresError, OSError, ValueError, KeyError, TypeError) as error:
        logging.error("Finance job failed: %s", type(error).__name__)
        mark_failed(publication, error, request)
        raise


def link_reporter(blobs, kind: str, publication=None):
    """Progress writer for the portal's connection status (`link` publication or `published/link.json`)."""
    write_link = getattr(publication, "write_link", None)
    status_blob = None if write_link is not None else blobs.get_blob_client("published", LINK_STATUS)
    started = now()

    def report(**fields):
        current = {"version": 1, "kind": kind, "started_at": started, "updated_at": now(), **fields}
        report.state = {**report.state, **current}
        if write_link is not None:
            write_link(report.state)
        else:
            status_blob.upload_blob(encoded(report.state), overwrite=True,
                                    content_settings=ContentSettings(content_type="application/json",
                                                                     cache_control="no-store"))
    report.state = {}
    return report


def commit_publication(checkpoint, db) -> dict:
    activity = db.activity() or owner_activity.empty()
    published = publish(db.inputs(), db.state(), db.edits(), db.net_worth_history(), db.net_worth_backfill(), activity, db.manual_balances())
    db.put_activity(activity)
    db.put_net_worth_history(published.pop("net_worth_history"))
    checkpoint.commit()
    return published


def migrate_finance() -> int:
    """Idempotently migrate finance-state/finance.sqlite into Postgres and publish without calling Plaid."""
    if not is_postgres_enabled():
        raise DataError("DATABASE_URL must be set to run migrate-finance")
    if _warm_runtime is not None:
        blobs, publication = _warm_runtime.migrate_services()
    else:
        storage_url = os.environ.get("ATLAS_STORAGE_URL")
        blobs = BlobServiceClient(azure_url(storage_url, ".blob.core.windows.net"), credential=credential()) if storage_url else None
        publication = PostgresPublication(os.environ["DATABASE_URL"])
    checkpoint = finance_checkpoint(blobs, wait_seconds=600)
    try:
        with checkpoint as db:
            published = commit_publication(checkpoint, db)
    except (ResourceExistsError, CheckpointBusyError):
        print("Finance checkpoint busy; skipping migrate-finance.", flush=True)
        return 1
    publication.write(published)
    print("Finance Postgres migration and publication saved.", flush=True)
    return 0


def _cancellable_sleep(cancel_event: threading.Event):
    def _sleep(seconds: float) -> None:
        if cancel_event.wait(seconds):
            raise DataError("Connection cancelled")
    return _sleep


def register_webhooks() -> int:
    """Register ATLAS_WEBHOOK_URL on every saved Plaid Production Item via /item/webhook/update."""
    target = webhook_url()
    if not target:
        raise DataError("ATLAS_WEBHOOK_URL is not configured")
    blobs, secrets, _ = services()
    client = plaid_client(secrets)
    checkpoint = finance_checkpoint(blobs, wait_seconds=60)
    try:
        with checkpoint as db:
            keys = list(db.state()["items"].keys())
    except (ResourceExistsError, CheckpointBusyError):
        print("Finance checkpoint busy; skipping register-webhooks.", flush=True)
        return 1
    if not keys:
        raise DataError("No Production connections in hosted database")
    updated = 0
    for key in keys:
        try:
            token = secrets.get_secret("plaid-production-item-" + key).value
            if not token:
                raise DataError("Missing access token in Key Vault")
            client.call("/item/webhook/update", access_token=token, webhook=target)
            updated += 1
        except (DataError, AzureError, KeyError, TypeError, ValueError) as error:
            logging.error("Webhook registration failed: %s", type(error).__name__)
    print(f"Registered webhooks for {updated} of {len(keys)} connections.", flush=True)
    return 0 if updated == len(keys) else 1


def link(kind: str, returns_to: str | None = None, cancel_event: threading.Event | None = None):
    if kind not in PRODUCTS:
        raise ValueError("Unknown connection type")
    returns_to = return_url(returns_to)
    blobs, secrets, publication = services()
    invalidate_secrets(secrets)
    report = link_reporter(blobs, kind, publication)
    report(status="starting")
    try:
        client = plaid_client(secrets)
        if cancel_event is not None:
            key, item = add_connection(
                client, secrets, PRODUCTS[kind], report, sleep=_cancellable_sleep(cancel_event), returns_to=returns_to
            )
        else:
            key, item = add_connection(client, secrets, PRODUCTS[kind], report, returns_to=returns_to)
        invalidate_secrets(secrets, "plaid-production-item-" + key)
        report(status="syncing", institution=item["institution"])
        # Wait for an in-progress hourly sync instead of failing the new connection.
        checkpoint = finance_checkpoint(blobs, wait_seconds=600)
        with checkpoint as db:
            state = db.state()
            if key in state["items"]:
                raise DataError("This institution login is already connected")
            token = secrets.get_secret("plaid-production-item-" + key).value
            synced = sync_item(client, token, item)
            connection_data(synced, "production")
            state["items"][key] = synced
            if hasattr(db, "save_delta"):
                db.save_delta(key, synced, synced.get("transactions") or {}, (), accounts_changed=True)
            else:
                db.save(state)
            published = commit_publication(checkpoint, db)
        publication.write(published)
        report(status="done", institution=item["institution"])
        return 0
    except (DataError, AzureError, PostgresError, CheckpointBusyError, OSError, ValueError, KeyError, TypeError) as error:
        logging.error("Connection failed: %s", type(error).__name__)
        message = str(error) if isinstance(error, DataError) else "Connection failed (" + type(error).__name__ + ")"
        report(status="failed", error=message, url=None)
        return 1


def saved_connection(blob, key: str) -> dict:
    """Read one connection without the writer lease, so a running sync cannot delay opening Plaid."""
    with tempfile.TemporaryDirectory(prefix="atlas-finance-") as folder:
        path = Path(folder) / "finance.sqlite"
        with path.open("xb") as handle:
            os.chmod(path, 0o600)
            blob.download_blob().readinto(handle)
        item = Database(path).state()["items"].get(key)
    if item is None:
        raise DataError("This connection no longer exists")
    return item


def lookup_connection(blobs, key: str) -> dict:
    if is_postgres_enabled():
        connect = _warm_runtime.postgres_connect if _warm_runtime is not None else None
        seeded, item = read_postgres_connection(os.environ["DATABASE_URL"], key, connect=connect)
        if seeded:
            if item is None:
                raise DataError("This connection no longer exists")
            return item
        if blobs is None:
            raise DataError("This connection no longer exists")
    return saved_connection(blobs.get_blob_client("finance-state", "finance.sqlite"), key)


def reconnect(connection_key: str, returns_to: str | None = None, cancel_event: threading.Event | None = None):
    """Repair an expired bank login in place, keeping the Item, its history and its account mapping."""
    if not re.fullmatch(r"[0-9a-f]{24}", connection_key):
        raise ValueError("Invalid connection")
    returns_to = return_url(returns_to)
    blobs, secrets, publication = services()
    invalidate_secrets(secrets)
    report = link_reporter(blobs, "reconnect", publication)
    report(status="starting")
    try:
        institution = lookup_connection(blobs, connection_key)["institution"]
        report(status="starting", institution=institution)
        token = secrets.get_secret("plaid-production-item-" + connection_key).value
        if not token:
            raise DataError("Missing access token in Key Vault")
        client = plaid_client(secrets)
        if cancel_event is not None:
            await_reconnect(client, token, report, sleep=_cancellable_sleep(cancel_event), returns_to=returns_to)
        else:
            await_reconnect(client, token, report, returns_to=returns_to)
        report(status="syncing", url=None)
        checkpoint = finance_checkpoint(blobs, wait_seconds=600)
        with checkpoint as db:
            state = db.state()
            if connection_key not in state["items"]:
                raise DataError("This connection no longer exists")
            previous = state["items"][connection_key]
            try:
                updated = sync_item(client, token, previous)
            except PlaidError as error:
                raise DataError(f"{institution} still needs a sign-in; try Reconnect again"
                                if error.code == "ITEM_LOGIN_REQUIRED" else
                                f"Signed in, but the sync failed: {error}. Try Sync now") from error
            connection_data(updated, "production")
            state["items"][connection_key] = updated
            if hasattr(db, "save_deltas"):
                db.save_deltas({connection_key: diff_connection_delta(previous, updated)})
            else:
                db.save(state)
            published = commit_publication(checkpoint, db)
        publication.write(published)
        report(status="done")
        return 0
    except (DataError, AzureError, PostgresError, CheckpointBusyError, OSError, ValueError, KeyError, TypeError) as error:
        logging.error("Reconnect failed: %s", type(error).__name__)
        message = str(error) if isinstance(error, DataError) else "Reconnect failed (" + type(error).__name__ + ")"
        report(status="failed", error=message, url=None)
        return 1


def main(argv=None):
    logging.basicConfig(level=logging.WARNING)
    argv = sys.argv[1:] if argv is None else argv
    try:
        if argv[:1] == ["link"] and len(argv) in (2, 3):
            return link(*argv[1:])
        if argv[:1] == ["reconnect"] and len(argv) in (2, 3):
            return reconnect(*argv[1:])
        if argv[:1] == ["classify"] and len(argv) in (2, 3):
            request_id = argv[2] if len(argv) == 3 else None
            if request_id is not None:
                request_id = owner_activity.text(request_id, 80)
            return run(decode_changes(argv[1]), request_id=request_id)
        if argv[:1] == ["activity"] and len(argv) == 2:
            if len(argv[1]) > 12000:
                raise DataError("Activity payload too large")
            try:
                action = json.loads(base64.urlsafe_b64decode(argv[1] + "=" * (-len(argv[1]) % 4)))
            except (binascii.Error, UnicodeDecodeError, json.JSONDecodeError) as error:
                raise DataError("Unreadable activity payload") from error
            return run(action=owner_activity.validate(action))
        if argv[:1] == ["plan"] and len(argv) == 2:
            from portal import finance_plan
            if len(argv[1]) > 12000:
                raise DataError("Cash plan payload too large")
            try:
                plan = json.loads(base64.urlsafe_b64decode(argv[1] + "=" * (-len(argv[1]) % 4)))
            except (binascii.Error, UnicodeDecodeError, json.JSONDecodeError) as error:
                raise DataError("Unreadable cash plan payload") from error
            return run(plan=finance_plan.validate(plan))
        if argv[:1] == ["manual-balance"] and len(argv) == 2:
            from portal import manual_balances as manual_store
            if len(argv[1]) > 12000:
                raise DataError("Manual balance payload too large")
            try:
                update = json.loads(base64.urlsafe_b64decode(argv[1] + "=" * (-len(argv[1]) % 4)))
            except (binascii.Error, UnicodeDecodeError, json.JSONDecodeError) as error:
                raise DataError("Unreadable manual balance payload") from error
            return run(manual_balance=manual_store.validate(update))
        if argv == ["migrate-finance"]:
            return migrate_finance()
        if argv == ["register-webhooks"]:
            return register_webhooks()
        if argv[:1] == ["sync"] and len(argv) == 2:
            if not re.fullmatch(r"[0-9a-f]{24}", argv[1]):
                raise ValueError("Invalid connection")
            return run(connection_keys={argv[1]})
        if argv[:1] == ["focus"] and len(argv) == 2:
            return run_focus(focus_store.decode_batch(argv[1]))
        if argv[:1] == ["life"] and len(argv) == 2:
            return run_life(life_store.decode_batch(argv[1]))
        if argv:
            raise ValueError("Usage: python -m portal.worker [migrate-finance | register-webhooks | sync CONNECTION | link transactions|investments|liabilities [URL] | reconnect CONNECTION [URL] | classify PAYLOAD | activity PAYLOAD | plan PAYLOAD | manual-balance PAYLOAD | focus PAYLOAD | life PAYLOAD]")
        return run()
    except (DataError, AzureError, PostgresError, CheckpointBusyError, OSError, ValueError, KeyError, TypeError) as error:
        logging.error("Worker stopped: %s", type(error).__name__)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
