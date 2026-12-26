"""Warm internal-only HTTP worker service for Atlas Finance.

Keeps Python, Azure Managed Identity tokens, Key Vault/Blob clients, and a small
Postgres connection pool warm in memory so interactive syncs and edits run
without Container Apps Job cold starts while still serializing writes via the
Postgres advisory lock.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import hmac
import json
import logging
import os
import re
import signal
import threading
from typing import Any, Callable
import uuid

from azure.keyvault.secrets import SecretClient
from azure.storage.blob import BlobServiceClient

from portal import worker
from portal.postgres import PostgresPool, PostgresPublication, is_postgres_enabled
from portal.storage import AzurePublication, azure_url, credential
from portal.webhooks import (
    WebhookSyncDebouncer,
    WebhookUnavailableError,
    WebhookVerificationError,
    WebhookVerifier,
    connection_key_for_item,
    is_actionable_webhook,
)


MAX_BODY_BYTES = 128 * 1024
MAX_WEBHOOK_BODY_BYTES = 64 * 1024
CONNECTION_ID_RE = re.compile(r"^[0-9a-f]{24}$")
REQUEST_ID_RE = re.compile(r"^[\w-]{1,80}$")
FAST_SYNC_COMMANDS = frozenset({"classify", "activity", "plan", "manual-balance"})
DEFAULT_SYNC_TIMEOUT_SECONDS = 9.0


class WarmRuntime:
    """Process-level warm clients reused across HTTP-triggered worker runs."""

    def __init__(self):
        self._lock = threading.Lock()
        self._initialized = False
        self._identity = None
        self._blobs = None
        self._secrets = None
        self._pool: PostgresPool | None = None
        self._publication = None
        self._azure_publication = None

    def _ensure_initialized(self) -> None:
        if self._initialized:
            return
        with self._lock:
            if self._initialized:
                return
            self._identity = credential()
            storage_url = os.environ.get("ATLAS_STORAGE_URL")
            if storage_url:
                self._blobs = BlobServiceClient(
                    azure_url(storage_url, ".blob.core.windows.net"),
                    credential=self._identity,
                )
            vault_url = os.environ.get("ATLAS_VAULT_URL")
            if vault_url:
                self._secrets = worker.CachedSecretClient(
                    SecretClient(
                        azure_url(vault_url, ".vault.azure.net"),
                        credential=self._identity,
                    )
                )
            if is_postgres_enabled():
                database_url = os.environ["DATABASE_URL"]
                self._pool = PostgresPool(database_url)
                self._publication = PostgresPublication(database_url, connect=self._pool.connect)
            else:
                self._publication = AzurePublication()
                self._azure_publication = self._publication
            self._initialized = True

    def postgres_connect(self, database_url: str):
        self._ensure_initialized()
        if self._pool is None:
            raise RuntimeError("Postgres pool is not configured")
        return self._pool.connect(database_url)

    def services(self):
        self._ensure_initialized()
        if self._secrets is None:
            raise ValueError("ATLAS_VAULT_URL is not configured")
        return self._blobs, self._secrets, self._publication

    def focus_services(self):
        self._ensure_initialized()
        if self._blobs is None:
            raise ValueError("ATLAS_STORAGE_URL is not configured")
        if self._azure_publication is None:
            self._azure_publication = AzurePublication()
        return self._blobs, self._azure_publication

    def migrate_services(self):
        self._ensure_initialized()
        return self._blobs, self._publication

    def close(self) -> None:
        with self._lock:
            if self._pool is not None:
                self._pool.close_all()
                self._pool = None
            self._initialized = False


def validate_args(raw: Any) -> list[str]:
    """Strictly validate allowed worker CLI argument vectors before dispatching."""
    if not isinstance(raw, list):
        raise ValueError("args must be a list of strings")
    if len(raw) > 3:
        raise ValueError("Too many worker arguments")
    args: list[str] = []
    for item in raw:
        if not isinstance(item, str) or "\x00" in item:
            raise ValueError("Worker arguments must be valid strings")
        args.append(item)

    if not args:
        return args

    cmd = args[0]
    if cmd == "classify" and len(args) in (2, 3):
        if not (1 <= len(args[1]) <= 60000):
            raise ValueError("Invalid classify payload length")
        if len(args) == 3 and not REQUEST_ID_RE.fullmatch(args[2]):
            raise ValueError("Invalid request_id")
        return args
    if cmd in ("activity", "plan", "manual-balance") and len(args) == 2:
        if not (1 <= len(args[1]) <= 12000):
            raise ValueError(f"Invalid {cmd} payload length")
        return args
    if cmd in ("focus", "life") and len(args) == 2:
        if not (1 <= len(args[1]) <= 45000):
            raise ValueError(f"Invalid {cmd} payload length")
        return args
    if cmd == "link" and len(args) in (2, 3):
        if args[1] not in worker.PRODUCTS:
            raise ValueError("Unknown connection kind")
        if len(args) == 3:
            worker.return_url(args[2])
        return args
    if cmd == "reconnect" and len(args) in (2, 3):
        if not CONNECTION_ID_RE.fullmatch(args[1]):
            raise ValueError("Invalid connection id")
        if len(args) == 3:
            worker.return_url(args[2])
        return args
    if cmd in ("migrate-finance", "register-webhooks") and len(args) == 1:
        return args
    if cmd == "sync" and len(args) == 2:
        if not CONNECTION_ID_RE.fullmatch(args[1]):
            raise ValueError("Invalid connection id")
        return args

    raise ValueError("Unsupported or malformed worker command")


@dataclass
class _ActiveTask:
    id: str
    command: str
    is_link: bool
    cancel_event: threading.Event
    done_event: threading.Event = field(default_factory=threading.Event)
    exit_code: int | None = None
    error_type: str | None = None


class WorkerDispatcher:
    """Runs validated worker commands in daemon threads and tracks active work."""

    def __init__(
        self,
        runner: Callable[[list[str], threading.Event], int] | None = None,
        sync_timeout: float = DEFAULT_SYNC_TIMEOUT_SECONDS,
    ):
        self._runner = runner or self._default_runner
        self._sync_timeout = max(0.01, float(sync_timeout))
        self._lock = threading.Lock()
        # Serialize fast in-process mutations so back-to-back edits hand off immediately
        # instead of hitting PostgresCheckpoint's 15s cross-process advisory-lock retry sleep.
        self._mutation_lock = threading.Lock()
        self._active: dict[str, _ActiveTask] = {}

    @staticmethod
    def _default_runner(args: list[str], cancel_event: threading.Event) -> int:
        if args[:1] == ["link"] and len(args) in (2, 3):
            return worker.link(*args[1:], cancel_event=cancel_event)
        if args[:1] == ["reconnect"] and len(args) in (2, 3):
            return worker.reconnect(*args[1:], cancel_event=cancel_event)
        return worker.main(args)

    def dispatch(self, raw_args: Any) -> str:
        task_id, _ = self.dispatch_request(raw_args, sync=False)
        return task_id

    def dispatch_request(
        self,
        raw_args: Any,
        *,
        sync: bool = False,
        timeout: float | None = None,
    ) -> tuple[str, str]:
        args = validate_args(raw_args)
        task_id = uuid.uuid4().hex[:16]
        command = args[0] if args else "sync"
        cancel_event = threading.Event()
        task = _ActiveTask(
            id=task_id,
            command=command,
            is_link=command in ("link", "reconnect"),
            cancel_event=cancel_event,
        )
        with self._lock:
            self._active[task_id] = task

        thread = threading.Thread(
            target=self._run_task,
            args=(task, args),
            name=f"atlas-worker-{command}-{task_id[:6]}",
            daemon=True,
        )
        try:
            thread.start()
        except BaseException:
            with self._lock:
                self._active.pop(task_id, None)
            raise

        if not sync or command not in FAST_SYNC_COMMANDS:
            return task_id, "queued"

        wait_seconds = self._sync_timeout if timeout is None else max(0.01, float(timeout))
        if not task.done_event.wait(timeout=wait_seconds):
            return task_id, "queued"
        if task.error_type is not None:
            return task_id, "error"
        return task_id, "saved" if task.exit_code == 0 else "failed"

    def _run_task(self, task: _ActiveTask, args: list[str]) -> None:
        try:
            if task.command in FAST_SYNC_COMMANDS:
                with self._mutation_lock:
                    code = self._runner(args, task.cancel_event)
            else:
                code = self._runner(args, task.cancel_event)
            task.exit_code = code
            if code != 0:
                logging.warning("Worker task %s (%s) exited with status %s", task.id, task.command, code)
        except Exception as error:
            task.error_type = type(error).__name__
            logging.error("Unhandled worker task %s (%s) error: %s", task.id, task.command, task.error_type)
        finally:
            task.done_event.set()
            with self._lock:
                self._active.pop(task.id, None)

    def status(self) -> dict[str, Any]:
        with self._lock:
            tasks = list(self._active.values())
        return {
            "running": bool(tasks),
            "links": [task.id for task in tasks if task.is_link],
        }

    def cancel_links(self) -> int:
        with self._lock:
            links = [task for task in self._active.values() if task.is_link]
        for task in links:
            task.cancel_event.set()
        return len(links)


class WorkerHTTPServer(ThreadingHTTPServer):
    allow_reuse_address = True
    daemon_threads = True

    def __init__(
        self,
        server_address: tuple[str, int],
        dispatcher: WorkerDispatcher,
        token_provider: Callable[[], str] | None = None,
        webhook_verifier: WebhookVerifier | None = None,
        webhook_debouncer: WebhookSyncDebouncer | None = None,
    ):
        self.dispatcher = dispatcher
        self.token_provider = token_provider or (lambda: os.environ.get("ATLAS_WORKER_TOKEN", "").strip())
        self.webhook_verifier = webhook_verifier or WebhookVerifier(
            client_provider=lambda: worker.plaid_client(worker.services()[1])
        )
        self.webhook_debouncer = webhook_debouncer or WebhookSyncDebouncer(dispatcher.dispatch)
        super().__init__(server_address, WorkerRequestHandler)

    def server_close(self) -> None:
        self.webhook_debouncer.close()
        super().server_close()


class WorkerRequestHandler(BaseHTTPRequestHandler):
    server: WorkerHTTPServer

    def log_message(self, format: str, *args: Any) -> None:
        # Never log headers, bearer tokens, or request payloads.
        logging.info("worker-http %s", format % args)

    def _send_json(self, status: int, body: dict[str, Any]) -> None:
        payload = json.dumps(body, ensure_ascii=True, separators=(",", ":")).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(payload)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(payload)

    def _authenticate(self) -> bool:
        expected = self.server.token_provider()
        if not expected:
            self._send_json(HTTPStatus.SERVICE_UNAVAILABLE, {"error": "Worker token is not configured"})
            return False
        header = self.headers.get("Authorization") or ""
        if not header.startswith("Bearer "):
            self._send_json(HTTPStatus.UNAUTHORIZED, {"error": "Unauthorized"})
            return False
        provided = header[7:]
        if not provided or not hmac.compare_digest(provided, expected):
            self._send_json(HTTPStatus.UNAUTHORIZED, {"error": "Unauthorized"})
            return False
        return True

    def _read_raw_body(self, max_bytes: int) -> tuple[bool, bytes]:
        raw_length = self.headers.get("Content-Length")
        if raw_length is None:
            self._send_json(HTTPStatus.BAD_REQUEST, {"error": "Missing Content-Length"})
            return False, b""
        try:
            length = int(raw_length)
        except ValueError:
            self._send_json(HTTPStatus.BAD_REQUEST, {"error": "Invalid Content-Length"})
            return False, b""
        if length < 0 or length > max_bytes:
            self._send_json(HTTPStatus.REQUEST_ENTITY_TOO_LARGE, {"error": "Request body too large"})
            return False, b""
        return True, self.rfile.read(length) if length else b""

    def _read_json_body(self) -> tuple[bool, Any]:
        ok, raw = self._read_raw_body(MAX_BODY_BYTES)
        if not ok:
            return False, None
        try:
            parsed = json.loads(raw.decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError):
            self._send_json(HTTPStatus.BAD_REQUEST, {"error": "Invalid JSON body"})
            return False, None
        return True, parsed

    def _handle_webhook(self) -> None:
        if not self._authenticate():
            return
        signature = self.headers.get("Plaid-Verification")
        if not signature or not signature.strip():
            logging.warning("Rejected Plaid webhook: missing Plaid-Verification header")
            self._send_json(HTTPStatus.UNAUTHORIZED, {"error": "Missing webhook signature"})
            return
        ok, raw_body = self._read_raw_body(MAX_WEBHOOK_BODY_BYTES)
        if not ok:
            return
        if not raw_body:
            self._send_json(HTTPStatus.BAD_REQUEST, {"error": "Empty webhook body"})
            return
        try:
            self.server.webhook_verifier.verify(signature, raw_body)
        except WebhookVerificationError as error:
            logging.warning("Rejected Plaid webhook: %s", error.reason)
            self._send_json(HTTPStatus.UNAUTHORIZED, {"error": "Invalid webhook signature"})
            return
        except WebhookUnavailableError:
            logging.error("Plaid webhook verification unavailable")
            self._send_json(HTTPStatus.SERVICE_UNAVAILABLE, {"error": "Webhook verification unavailable"})
            return

        try:
            payload = json.loads(raw_body.decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError):
            self._send_json(HTTPStatus.BAD_REQUEST, {"error": "Invalid JSON body"})
            return
        if not isinstance(payload, dict):
            self._send_json(HTTPStatus.BAD_REQUEST, {"error": "Webhook payload must be a JSON object"})
            return

        webhook_type = payload.get("webhook_type")
        webhook_code = payload.get("webhook_code")
        if not isinstance(webhook_type, str) or not isinstance(webhook_code, str):
            self._send_json(HTTPStatus.BAD_REQUEST, {"error": "Missing webhook_type or webhook_code"})
            return

        if not is_actionable_webhook(webhook_type, webhook_code):
            logging.info("Ignored non-actionable Plaid webhook %s:%s", webhook_type, webhook_code)
            self._send_json(HTTPStatus.OK, {"ok": True, "ignored": True})
            return

        item_id = payload.get("item_id")
        connection_key = connection_key_for_item(item_id) if isinstance(item_id, str) and item_id.strip() else None
        self.server.webhook_debouncer.schedule(connection_key)
        logging.info("Accepted actionable Plaid webhook %s:%s", webhook_type, webhook_code)
        self._send_json(HTTPStatus.OK, {"ok": True})

    def do_GET(self) -> None:
        path = self.path.split("?", 1)[0]
        if path == "/healthz":
            self._send_json(HTTPStatus.OK, {"ok": True})
            return
        if path == "/status":
            if not self._authenticate():
                return
            self._send_json(HTTPStatus.OK, self.server.dispatcher.status())
            return
        self._send_json(HTTPStatus.NOT_FOUND, {"error": "Not found"})

    def do_POST(self) -> None:
        path = self.path.split("?", 1)[0]
        if path == "/webhook":
            self._handle_webhook()
            return
        if path == "/cancel-links":
            if not self._authenticate():
                return
            cancelled = self.server.dispatcher.cancel_links()
            self._send_json(HTTPStatus.OK, {"cancelled": cancelled})
            return
        if path != "/run":
            self._send_json(HTTPStatus.NOT_FOUND, {"error": "Not found"})
            return
        if not self._authenticate():
            return
        ok, payload = self._read_json_body()
        if not ok:
            return
        if not isinstance(payload, dict) or "args" not in payload:
            self._send_json(HTTPStatus.BAD_REQUEST, {"error": "Body must be JSON object with args"})
            return
        sync = payload.get("sync", False)
        if not isinstance(sync, bool):
            self._send_json(HTTPStatus.BAD_REQUEST, {"error": "sync must be a boolean"})
            return
        try:
            task_id, outcome = self.server.dispatcher.dispatch_request(payload["args"], sync=sync)
        except ValueError as error:
            self._send_json(HTTPStatus.BAD_REQUEST, {"error": str(error)})
            return
        if outcome == "saved":
            self._send_json(HTTPStatus.OK, {"ok": True, "status": "saved", "id": task_id})
            return
        if outcome == "failed":
            self._send_json(HTTPStatus.OK, {"ok": False, "status": "failed", "id": task_id})
            return
        if outcome == "error":
            self._send_json(
                HTTPStatus.INTERNAL_SERVER_ERROR,
                {"ok": False, "status": "failed", "error": "Worker execution failed", "id": task_id},
            )
            return
        self._send_json(HTTPStatus.ACCEPTED, {"accepted": True, "id": task_id, "status": "queued"})


def create_server(
    host: str = "0.0.0.0",
    port: int | None = None,
    dispatcher: WorkerDispatcher | None = None,
    token_provider: Callable[[], str] | None = None,
    webhook_verifier: WebhookVerifier | None = None,
    webhook_debouncer: WebhookSyncDebouncer | None = None,
) -> WorkerHTTPServer:
    resolved_port = int(os.environ.get("PORT", "8081")) if port is None else port
    return WorkerHTTPServer(
        (host, resolved_port),
        dispatcher or WorkerDispatcher(),
        token_provider=token_provider,
        webhook_verifier=webhook_verifier,
        webhook_debouncer=webhook_debouncer,
    )


def main() -> int:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    runtime = WarmRuntime()
    worker.set_warm_runtime(runtime)
    host = os.environ.get("HOST", "0.0.0.0")
    port = int(os.environ.get("PORT", "8081"))
    server = create_server(host=host, port=port)

    def _handle_shutdown(signum: int, _frame: Any) -> None:
        logging.info("Received signal %s; shutting down worker server", signum)
        threading.Thread(target=server.shutdown, daemon=True).start()

    for sig in (signal.SIGTERM, signal.SIGINT):
        signal.signal(sig, _handle_shutdown)

    logging.info("Atlas warm worker listening on %s:%s", host, port)
    try:
        server.serve_forever()
    finally:
        server.server_close()
        worker.set_warm_runtime(None)
        runtime.close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
