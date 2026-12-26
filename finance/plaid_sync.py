#!/usr/bin/env python3
"""Read-only Plaid import via Hosted Link; secrets stay in macOS Keychain."""

from __future__ import annotations

import argparse
from contextlib import contextmanager
from copy import deepcopy
from datetime import date, datetime, timedelta, timezone
import fcntl
import getpass
import hashlib
import json
import math
import os
from pathlib import Path
import re
import sys
import time
from urllib.error import HTTPError, URLError
from urllib.parse import urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener
import uuid
import webbrowser

from analyze import DataError, inside, load_json, write_private


ENVIRONMENTS = ("sandbox", "production")
PRODUCTS = ("transactions", "investments", "liabilities")
DEFAULT_ROOT = Path(__file__).resolve().parent / "private"


def now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


class PlaidError(DataError):
    def __init__(self, code: str, request_id: str = ""):
        self.code = code if re.fullmatch(r"[A-Z0-9_]{1,100}", code) else "API_ERROR"
        safe_id = request_id if re.fullmatch(r"[A-Za-z0-9_-]{1,100}", request_id) else ""
        super().__init__(self.code + (f" (request {safe_id})" if safe_id else ""))


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        raise PlaidError("UNEXPECTED_REDIRECT")


class Client:
    def __init__(self, environment: str, client_id: str, secret: str):
        if environment not in ENVIRONMENTS:
            raise DataError("Unsupported Plaid environment")
        self.base = f"https://{environment}.plaid.com"
        self.credentials = {"client_id": client_id, "secret": secret}
        self.opener = build_opener(NoRedirect())

    def call(self, endpoint: str, **payload) -> dict:
        # Never retry token exchanges automatically: a lost response may have consumed the token.
        request = Request(self.base + endpoint,
                          data=json.dumps({**payload, **self.credentials}).encode(),
                          headers={"Content-Type": "application/json", "Plaid-Version": "2020-09-14"})
        try:
            with self.opener.open(request, timeout=45) as response:
                result = json.load(response)
        except HTTPError as error:
            try:
                detail = json.loads(error.read())
            except (ValueError, UnicodeError):
                raise PlaidError(f"HTTP_{error.code}") from None
            if not isinstance(detail, dict):
                raise PlaidError(f"HTTP_{error.code}") from None
            raise PlaidError(str(detail.get("error_code", "API_ERROR")),
                             str(detail.get("request_id", ""))) from None
        except (URLError, TimeoutError, OSError):
            raise PlaidError("NETWORK_ERROR") from None
        except (ValueError, UnicodeError):
            raise PlaidError("INVALID_RESPONSE") from None
        if not isinstance(result, dict):
            raise PlaidError("INVALID_RESPONSE")
        return result


class Keychain:
    def __init__(self, root: Path, environment: str):
        if sys.platform != "darwin":
            raise DataError("This importer requires macOS Keychain")
        try:
            from keyring.backends.macOS import Keyring
            from keyring.errors import KeyringError
        except ImportError:
            raise DataError("Install finance/requirements-plaid.txt in your Python environment") from None
        self.backend = Keyring()
        self.error_type = KeyringError
        digest = hashlib.sha256(str(root.resolve()).encode()).hexdigest()[:24]
        self.service = f"atlas.plaid.{environment}.{digest}"

    def get(self, name: str) -> str:
        try:
            value = self.backend.get_password(self.service, name)
        except self.error_type:
            raise DataError("Keychain read failed; unlock your login keychain") from None
        if not value:
            raise DataError(f"Missing Keychain entry: {name}; run configure or reconnect")
        return value

    def set(self, name: str, value: str) -> None:
        if not isinstance(value, str) or not value:
            raise DataError("Cannot store an empty Plaid credential")
        try:
            self.backend.set_password(self.service, name, value)
        except self.error_type:
            raise DataError("Keychain write failed; no credential was written to a file") from None

    def delete(self, name: str) -> None:
        try:
            if self.backend.get_password(self.service, name) is not None:
                self.backend.delete_password(self.service, name)
        except self.error_type:
            raise DataError("Keychain removal failed") from None


def state_path(root: Path, environment: str) -> Path:
    if environment not in ENVIRONMENTS:
        raise DataError("Unsupported Plaid environment")
    return inside(root, f"plaid/{environment}/state.json")


def read_state(root: Path, environment: str) -> dict:
    path = state_path(root, environment)
    if not path.exists():
        return {"version": 1, "environment": environment, "user_id": str(uuid.uuid4()),
                "items": {}, "pending": None}
    state = load_json(path)
    if (state.get("version") != 1 or state.get("environment") != environment
            or not isinstance(state.get("items"), dict)):
        raise DataError("Invalid Plaid state version or environment")
    return state


def save_state(root: Path, state: dict) -> None:
    write_private(state_path(root, state["environment"]), json.dumps(state, allow_nan=False) + "\n", root)


@contextmanager
def locked(root: Path):
    path = inside(root, "plaid/.lock")
    path.parent.mkdir(parents=True, mode=0o700, exist_ok=True)
    with os.fdopen(os.open(path, os.O_CREAT | os.O_RDWR, 0o600), "a") as handle:
        try:
            fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            raise DataError("Another Plaid command is running for this private folder") from None
        try:
            yield
        finally:
            fcntl.flock(handle, fcntl.LOCK_UN)


def sync_transactions(client, token: str, previous: dict) -> tuple[dict, str, str]:
    starting_cursor = previous.get("cursor", "")
    original = previous.get("transactions", {})
    for attempt in range(3):
        rows, cursor = deepcopy(original), starting_cursor
        seen = {cursor}
        try:
            for _ in range(1000):
                page = client.call("/transactions/sync", access_token=token, cursor=cursor, count=500)
                for row in page["added"] + page["modified"]:
                    if row.get("pending_transaction_id"):
                        rows.pop(row["pending_transaction_id"], None)
                    rows[row["transaction_id"]] = row
                for row in page["removed"]:
                    rows.pop(row["transaction_id"], None)
                cursor = page["next_cursor"]
                if not page["has_more"]:
                    return rows, cursor, page.get("transactions_update_status", "UNKNOWN")
                if cursor in seen:
                    raise DataError("Plaid transaction pagination did not advance")
                seen.add(cursor)
            raise DataError("Plaid transaction pagination exceeded its safety limit")
        except PlaidError as error:
            if error.code != "TRANSACTIONS_SYNC_MUTATION_DURING_PAGINATION" or attempt == 2:
                raise
    raise DataError("Plaid transaction sync did not complete")


def investment_activity(client, token: str) -> dict:
    end = date.today()
    start = end - timedelta(days=90)
    rows, total = [], None
    for _ in range(1000):
        page = client.call("/investments/transactions/get", access_token=token,
                           start_date=start.isoformat(), end_date=end.isoformat(),
                           options={"offset": len(rows), "count": 500})
        if total is not None and page["total_investment_transactions"] != total:
            raise DataError("Investment history changed during pagination; retry sync")
        total = page["total_investment_transactions"]
        batch = page["investment_transactions"]
        rows.extend(batch)
        if len(rows) == total:
            if len({row["investment_transaction_id"] for row in rows}) != len(rows):
                raise DataError("Duplicate investment transaction IDs during pagination")
            return {"start_date": start.isoformat(), "end_date": end.isoformat(), "rows": rows}
        if not batch or len(rows) > total:
            raise DataError("Invalid investment transaction pagination")
    raise DataError("Investment pagination exceeded its safety limit")


def sync_item(client, token: str, item: dict) -> dict:
    result = deepcopy(item)
    accounts = client.call("/accounts/get", access_token=token)
    result["accounts"] = accounts["accounts"]
    if "transactions" in item["products"]:
        rows, cursor, status = sync_transactions(client, token, item)
        result.update(transactions=rows, cursor=cursor, transaction_status=status)
    if "investments" in item["products"]:
        holdings = client.call("/investments/holdings/get", access_token=token)
        result["holdings"] = holdings["holdings"]
        result["securities"] = holdings["securities"]
        # Holdings accounts carry the balances associated with the investment response.
        by_id = {row["account_id"]: row for row in result["accounts"]}
        by_id.update({row["account_id"]: row for row in holdings["accounts"]})
        result["accounts"] = list(by_id.values())
        result["investment_activity"] = investment_activity(client, token)
    if "liabilities" in item["products"]:
        # Loan details (rates, next payment); balances come from /accounts/get above.
        result["liabilities"] = client.call("/liabilities/get", access_token=token)["liabilities"]
    result.update(last_success=now(), last_attempt=now(), error=None)
    return result


def sync_all(client, secrets, root: Path, state: dict) -> bool:
    if not state["items"]:
        raise DataError("No connected accounts in this environment; run connect first")
    succeeded = True
    for key, item in list(state["items"].items()):
        try:
            updated = sync_item(client, secrets.get("item-" + key), item)
            connection_data(updated, state["environment"])
            state["items"][key] = updated
        except (DataError, KeyError, TypeError, ValueError) as error:
            # Preserve both old data and its cursor on failure; never label cached data fresh.
            message = str(error) if isinstance(error, DataError) else "Invalid Plaid response shape"
            item.update(last_attempt=now(), error=message)
            print(f"Plaid connection {key}: {message}", file=sys.stderr)
            succeeded = False
        save_state(root, state)
    return succeeded


def connect(client, secrets, root: Path, state: dict, products: list[str], resume: bool) -> None:
    if resume:
        if not state["pending"]:
            raise DataError("No pending Hosted Link session")
    else:
        if state["pending"]:
            raise DataError("A link is pending; use connect --resume or cancel-link first")
        payload = {"user": {"client_user_id": state["user_id"]}, "client_name": "Atlas Finance",
                   "products": products, "country_codes": ["US"], "language": "en",
                   "hosted_link": {}}
        if "transactions" in products:
            payload["transactions"] = {"days_requested": 730}
        response = client.call("/link/token/create", **payload)
        url = response["hosted_link_url"]
        parsed = urlsplit(url)
        if parsed.scheme != "https" or parsed.netloc != "secure.plaid.com":
            raise DataError("Plaid returned an unexpected Hosted Link URL")
        secrets.set("link", response["link_token"])
        secrets.set("link-url", url)
        state["pending"] = {"products": products, "expiration": response["expiration"]}
        save_state(root, state)
    url = secrets.get("link-url")
    if not webbrowser.open(url):
        raise DataError("Browser could not open Hosted Link; set your default browser and use connect --resume")
    print("Complete Hosted Link in your browser. Waiting up to 30 minutes; Ctrl-C leaves it resumable.")
    token = secrets.get("link")
    for _ in range(180):
        response = client.call("/link/token/get", link_token=token)
        for session in response.get("link_sessions", []):
            additions = session.get("results", {}).get("item_add_results", [])
            if additions:
                if len(additions) != 1:
                    raise DataError("Expected one institution per Hosted Link session")
                addition = additions[0]
                exchanged = client.call("/item/public_token/exchange",
                                        public_token=addition["public_token"])
                key = hashlib.sha256(exchanged["item_id"].encode()).hexdigest()[:24]
                secrets.set("item-" + key, exchanged["access_token"])
                state["items"][key] = {
                    "institution": (addition.get("institution") or {}).get("name", "Linked institution"),
                    "products": state["pending"]["products"], "accounts": [],
                    "connected_at": now(), "last_success": None, "error": None}
                state["pending"] = None
                save_state(root, state)
                secrets.delete("link")
                secrets.delete("link-url")
                print(f"Connected {key}. Run sync to retrieve data.")
                return
        time.sleep(10)
    raise DataError("Hosted Link timed out; complete it and use connect --resume within six hours")


def number(value) -> float | int | None:
    if value is None:
        return None
    if isinstance(value, bool) or not isinstance(value, (float, int)) or not math.isfinite(value):
        raise DataError("Plaid returned a non-finite or invalid numeric value")
    return value


def currency(row: dict) -> str:
    return row.get("iso_currency_code") or row.get("unofficial_currency_code") or "Unknown currency"


def connection_data(item: dict, environment: str) -> dict:
    """Only explicit display fields enter HTML; never Link, access tokens, or raw account IDs."""
    names = {a["account_id"]: a["name"] for a in item["accounts"]}
    accounts = []
    for account in item["accounts"]:
        balance = account["balances"]
        accounts.append({"name": account["name"], "type": account["type"],
                         "subtype": account.get("subtype"), "currency": currency(balance),
                         "current": number(balance.get("current")),
                         "available": number(balance.get("available")),
                         "balance_as_of": balance.get("last_updated_datetime")})
    transactions = [
        {"account": names.get(row["account_id"], "Unavailable account"), "date": row["date"],
         "name": row["name"], "amount": number(row["amount"]), "currency": currency(row),
         "pending": row["pending"]}
        for row in item.get("transactions", {}).values()]
    transactions.sort(key=lambda row: row["date"], reverse=True)
    securities = {row["security_id"]: row for row in item.get("securities", [])}
    holdings = []
    for row in item.get("holdings", []):
        security = securities.get(row["security_id"], {})
        holdings.append({"account": names.get(row["account_id"], "Unavailable account"),
                         "name": security.get("ticker_symbol") or security.get("name") or "Unknown security",
                         "quantity": number(row["quantity"]), "value": number(row["institution_value"]),
                         "currency": currency(row),
                         "price_as_of": row.get("institution_price_datetime") or row.get("institution_price_as_of")})
    activity = item.get("investment_activity")
    investments = [
        {"account": names.get(row["account_id"], "Unavailable account"), "date": row["date"],
         "name": row["name"], "type": row["type"], "amount": number(row["amount"]),
         "currency": currency(row)}
        for row in (activity["rows"] if activity else [])]
    return {"environment": environment, "institution": item["institution"],
            "products": item["products"], "last_success": item.get("last_success"),
            "last_attempt": item.get("last_attempt"), "error": item.get("error"),
            "transaction_status": item.get("transaction_status", "Not requested"),
            "accounts": accounts, "holdings": holdings,
            "transaction_count": len(transactions), "transactions": transactions[:200],
            "investment_count": len(investments),
            "investments": sorted(investments, key=lambda row: row["date"], reverse=True)[:200],
            "investment_start": activity["start_date"] if activity else None}


def dashboard_data(root: Path) -> list[dict]:
    connections = []
    for environment in ENVIRONMENTS:
        if state_path(root, environment).exists():
            state = read_state(root, environment)
            connections.extend(connection_data(item, environment) for item in state["items"].values())
    return connections


def rebuild(root: Path) -> None:
    from dashboard import build_data, render
    write_private(inside(root, "dashboard.html"), render(build_data(root)), root)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--private-root", type=Path, default=DEFAULT_ROOT)
    parser.add_argument("--environment", choices=ENVIRONMENTS, default="sandbox")
    commands = parser.add_subparsers(dest="command", required=True)
    commands.add_parser("configure", help="Prompt for API credentials and store them in macOS Keychain")
    link = commands.add_parser("connect", help="Authorize one institution with Plaid Hosted Link")
    link.add_argument("--products", nargs="+", choices=PRODUCTS, default=["transactions"])
    link.add_argument("--resume", action="store_true")
    commands.add_parser("cancel-link", help="Forget a pending local Link session")
    commands.add_parser("status", help="Show connection IDs, sync dates, and errors; no credentials")
    commands.add_parser("sync", help="Sync all connections in this environment and rebuild dashboard")
    watch = commands.add_parser("watch", help="Repeat sync and dashboard rebuild while this process runs")
    watch.add_argument("--interval", type=int, default=3600)
    remove = commands.add_parser("disconnect", help="Revoke a connection at Plaid and remove its local cache")
    remove.add_argument("connection")
    args = parser.parse_args()
    root = args.private_root.absolute()
    try:
        if args.command == "watch" and args.interval < 900:
            raise DataError("Use a sync interval of at least 900 seconds")
        with locked(root):
            state = read_state(root, args.environment)
            if args.command == "status":
                for key, item in state["items"].items():
                    print(f"{args.environment} {key}: {item['institution']} / {','.join(item['products'])}"
                          f" / last success: {item.get('last_success') or 'never'}"
                          f" / error: {item.get('error') or 'none'}")
                if not state["items"]:
                    print(f"No {args.environment} connections.")
                if state["pending"]:
                    print("Hosted Link pending; use connect --resume or cancel-link.")
                return 0
            secrets = Keychain(root, args.environment)
            if args.command == "configure":
                client_id = getpass.getpass("Plaid client ID (hidden): ").strip()
                secret = getpass.getpass(f"Plaid {args.environment} secret (hidden): ").strip()
                if not client_id or not secret:
                    raise DataError("Both credentials are required")
                secrets.set("client-id", client_id)
                secrets.set("secret", secret)
                save_state(root, state)
                print(f"Saved {args.environment} credentials in macOS Keychain.")
                return 0
            if args.command == "cancel-link":
                secrets.delete("link")
                secrets.delete("link-url")
                state["pending"] = None
                save_state(root, state)
                return 0
            client = Client(args.environment, secrets.get("client-id"), secrets.get("secret"))
            if args.command == "connect":
                connect(client, secrets, root, state, list(dict.fromkeys(args.products)), args.resume)
                return 0
            if args.command == "disconnect":
                if args.connection not in state["items"]:
                    raise DataError("Unknown connection ID; run status")
                client.call("/item/remove", access_token=secrets.get("item-" + args.connection))
                del state["items"][args.connection]
                save_state(root, state)
                secrets.delete("item-" + args.connection)
                rebuild(root)
                print("Connection revoked and removed from the regenerated dashboard.")
                return 0
        while True:
            with locked(root):
                state = read_state(root, args.environment)
                success = sync_all(client, secrets, root, state)
                rebuild(root)
                print(f"{now()} {args.environment}: dashboard rebuilt"
                      + ("." if success else "; failed connections retain dated cached data."), flush=True)
            if args.command == "sync":
                return 0 if success else 1
            time.sleep(args.interval)
    except KeyboardInterrupt:
        print("Stopped; saved data is preserved.", file=sys.stderr)
        return 130
    except (DataError, OSError, KeyError, ValueError, TypeError) as error:
        message = str(error) if isinstance(error, DataError) else type(error).__name__
        print(f"Plaid import failed: {message}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
