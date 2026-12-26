import hashlib
import json
import threading
import time
import unittest
from urllib.error import HTTPError
from urllib.request import Request, urlopen

from cryptography.hazmat.primitives.asymmetric import ec
import jwt

from portal.server import WorkerDispatcher, create_server, validate_args
from portal.webhooks import (
    WebhookSyncDebouncer,
    WebhookVerificationError,
    WebhookVerifier,
    connection_key_for_item,
    is_actionable_webhook,
)


class ValidateArgsTests(unittest.TestCase):
    def test_accepts_all_valid_worker_commands(self):
        valid = [
            [],
            ["classify", "eyJ4IjoxfQ"],
            ["classify", "eyJ4IjoxfQ", "req-123_abc"],
            ["activity", "eyJhIjoxfQ"],
            ["plan", "eyJwIjoxfQ"],
            ["manual-balance", "eyJtIjoxfQ"],
            ["link", "transactions"],
            ["link", "investments", "https://atlas.example/finance/connections"],
            ["link", "liabilities", "https://atlas.example/finance?tab=connections"],
            ["reconnect", "0123456789abcdef01234567"],
            ["reconnect", "0123456789abcdef01234567", "https://atlas.example/finance?tab=connections"],
            ["migrate-finance"],
            ["register-webhooks"],
            ["sync", "0123456789abcdef01234567"],
            ["focus", "eyJvcHMiOltdfQ"],
            ["life", "eyJvcHMiOltdfQ"],
        ]
        for args in valid:
            with self.subTest(args=args):
                self.assertEqual(validate_args(args), args)

    def test_rejects_unknown_or_malformed_commands(self):
        invalid = [
            "not-a-list",
            [123],
            ["unknown"],
            ["edits", "payload"],
            ["manual-balances", "payload"],
            ["classify"],
            ["classify", ""],
            ["classify", "x" * 60001],
            ["classify", "abc", "bad request id!"],
            ["classify", "abc", "req-1", "extra"],
            ["activity", ""],
            ["activity", "x" * 12001],
            ["plan", "x" * 12001],
            ["manual-balance", "x" * 12001],
            ["link", "invalid-kind"],
            ["link", "transactions", "http://atlas.example/finance/connections"],
            ["link", "transactions", "https://evil.example/other"],
            ["reconnect", "not-24-hex"],
            ["reconnect", "0123456789abcdef01234567", "https://evil.example/phish"],
            ["migrate-finance", "extra"],
            ["register-webhooks", "extra"],
            ["sync"],
            ["sync", "not-24-hex"],
            ["focus", "x" * 45001],
            ["life", "x" * 45001],
            ["migrate-finance\x00"],
        ]
        for args in invalid:
            with self.subTest(args=args):
                with self.assertRaises(ValueError):
                    validate_args(args)


class WorkerServerTests(unittest.TestCase):
    def _start_server(self, runner, token: str | None = "secret-worker-token", sync_timeout: float = 9.0):
        dispatcher = WorkerDispatcher(runner=runner, sync_timeout=sync_timeout)
        server = create_server(
            host="127.0.0.1",
            port=0,
            dispatcher=dispatcher,
            token_provider=lambda: token or "",
        )
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        port = server.server_address[1]
        return f"http://127.0.0.1:{port}", dispatcher

    def _request(self, url: str, method: str = "GET", body: bytes | None = None, headers: dict | None = None):
        req = Request(url, data=body, method=method, headers=headers or {})
        try:
            with urlopen(req, timeout=5) as resp:
                return resp.status, json.loads(resp.read().decode("utf-8"))
        except HTTPError as err:
            return err.code, json.loads(err.read().decode("utf-8"))

    def test_healthz_is_open_and_auth_enforced_on_run_status_cancel(self):
        ran: list[list[str]] = []
        base, _ = self._start_server(lambda args, _cancel: (ran.append(args), 0)[1], token="top-secret-token")

        status, body = self._request(f"{base}/healthz")
        self.assertEqual((status, body), (200, {"ok": True}))

        # Missing or wrong bearer token -> 401.
        for hdrs in ({}, {"Authorization": "Basic abc"}, {"Authorization": "Bearer wrong"}):
            for method, path, payload in (
                ("POST", "/run", b'{"args":[]}'),
                ("GET", "/status", None),
                ("POST", "/cancel-links", b""),
            ):
                code, _ = self._request(f"{base}{path}", method=method, body=payload, headers=hdrs)
                self.assertEqual(code, 401)
        self.assertEqual(ran, [])

        # Unconfigured token -> 503.
        base_unconf, _ = self._start_server(lambda args, _cancel: 0, token="")
        code, _ = self._request(
            f"{base_unconf}/run",
            method="POST",
            body=b'{"args":[]}',
            headers={"Authorization": "Bearer anything"},
        )
        self.assertEqual(code, 503)

    def test_run_validation_dispatch_status_and_link_cancellation(self):
        started = threading.Event()
        cancelled = threading.Event()
        recorded: list[list[str]] = []

        def runner(args: list[str], cancel_event: threading.Event) -> int:
            recorded.append(args)
            if args[:1] == ["link"]:
                started.set()
                if cancel_event.wait(5.0):
                    cancelled.set()
                    return 1
            return 0

        base, _ = self._start_server(runner, token="worker-tok")
        auth = {"Authorization": "Bearer worker-tok", "Content-Type": "application/json"}

        # Malformed body / invalid command -> 400.
        code, _ = self._request(f"{base}/run", method="POST", body=b"{bad", headers=auth)
        self.assertEqual(code, 400)
        code, _ = self._request(f"{base}/run", method="POST", body=b'{"args":["rm","-rf"]}', headers=auth)
        self.assertEqual(code, 400)

        # Valid sync request -> 202 and executes in background.
        code, body = self._request(f"{base}/run", method="POST", body=b'{"args":[]}', headers=auth)
        self.assertEqual(code, 202)
        self.assertTrue(body["accepted"])

        # Valid link request -> reflected in /status and cancelled via /cancel-links.
        code, link_body = self._request(
            f"{base}/run",
            method="POST",
            body=json.dumps({"args": ["link", "transactions", "https://atlas.example/finance/connections"]}).encode(),
            headers=auth,
        )
        self.assertEqual(code, 202)
        self.assertTrue(started.wait(5.0))

        code, status_body = self._request(f"{base}/status", headers={"Authorization": "Bearer worker-tok"})
        self.assertEqual(code, 200)
        self.assertTrue(status_body["running"])
        self.assertEqual(status_body["links"], [link_body["id"]])

        code, cancel_body = self._request(
            f"{base}/cancel-links", method="POST", body=b"", headers={"Authorization": "Bearer worker-tok"}
        )
        self.assertEqual((code, cancel_body), (200, {"cancelled": 1}))
        self.assertTrue(cancelled.wait(5.0))

        # Wait briefly for task cleanup from active map.
        deadline = time.monotonic() + 3.0
        while time.monotonic() < deadline:
            _, status_after = self._request(f"{base}/status", headers={"Authorization": "Bearer worker-tok"})
            if not status_after["running"]:
                break
            time.sleep(0.02)
        self.assertEqual(status_after, {"running": False, "links": []})
        self.assertIn([], recorded)

    def test_uncaught_background_exception_does_not_crash_server(self):
        done = threading.Event()

        def failing_runner(args: list[str], _cancel: threading.Event) -> int:
            try:
                if args == ["migrate-finance"]:
                    raise RuntimeError("synthetic-boom")
                return 0
            finally:
                done.set()

        base, _ = self._start_server(failing_runner, token="worker-tok")
        auth = {"Authorization": "Bearer worker-tok", "Content-Type": "application/json"}

        with self.assertLogs(level="ERROR") as logs:
            code, _ = self._request(
                f"{base}/run", method="POST", body=b'{"args":["migrate-finance"]}', headers=auth
            )
            self.assertEqual(code, 202)
            self.assertTrue(done.wait(5.0))
        self.assertTrue(any("RuntimeError" in line for line in logs.output))
        self.assertFalse(any("synthetic-boom" in line for line in logs.output))

        # Server remains healthy and responsive.
        code, body = self._request(f"{base}/healthz")
        self.assertEqual((code, body), (200, {"ok": True}))

    def test_sync_run_completes_fast_mutations_and_handles_validation_failures(self):
        ran: list[list[str]] = []

        def runner(args: list[str], _cancel: threading.Event) -> int:
            ran.append(args)
            if args[:2] == ["plan", "reject"]:
                return 1
            if args[:2] == ["activity", "crash"]:
                raise RuntimeError("synthetic-sync-crash")
            return 0

        base, _ = self._start_server(runner, token="worker-tok")
        auth = {"Authorization": "Bearer worker-tok", "Content-Type": "application/json"}

        # Non-boolean sync flag -> 400.
        code, _ = self._request(
            f"{base}/run", method="POST", body=b'{"args":["plan","ok"],"sync":"yes"}', headers=auth
        )
        self.assertEqual(code, 400)

        # All four fast non-Plaid mutations return 200 {"ok": True, "status": "saved", "id": ...}.
        for cmd_args in (
            ["classify", "eyJ4IjoxfQ", "req-1"],
            ["activity", "eyJhIjoxfQ"],
            ["plan", "eyJwIjoxfQ"],
            ["manual-balance", "eyJtIjoxfQ"],
        ):
            with self.subTest(args=cmd_args):
                code, body = self._request(
                    f"{base}/run",
                    method="POST",
                    body=json.dumps({"args": cmd_args, "sync": True}).encode(),
                    headers=auth,
                )
                self.assertEqual(code, 200)
                self.assertTrue(body["ok"])
                self.assertEqual(body["status"], "saved")
                self.assertTrue(body["id"])

        # Worker rejection (exit code 1, failure recorded in activity.failures) -> 200 structured failed status.
        with self.assertLogs(level="WARNING"):
            code, body = self._request(
                f"{base}/run",
                method="POST",
                body=json.dumps({"args": ["plan", "reject"], "sync": True}).encode(),
                headers=auth,
            )
        self.assertEqual(code, 200)
        self.assertFalse(body["ok"])
        self.assertEqual(body["status"], "failed")
        self.assertTrue(body["id"])

        # Unhandled runner exception -> 500 without crashing server.
        with self.assertLogs(level="ERROR"):
            code, body = self._request(
                f"{base}/run",
                method="POST",
                body=json.dumps({"args": ["activity", "crash"], "sync": True}).encode(),
                headers=auth,
            )
        self.assertEqual(code, 500)
        self.assertFalse(body["ok"])
        self.assertEqual(body["status"], "failed")
        self.assertEqual(len(ran), 6)

    def test_sync_run_falls_back_to_202_queued_on_timeout_and_finishes_in_background(self):
        release = threading.Event()
        finished = threading.Event()

        def slow_runner(args: list[str], _cancel: threading.Event) -> int:
            release.wait(5.0)
            finished.set()
            return 0

        base, _ = self._start_server(slow_runner, token="worker-tok", sync_timeout=0.08)
        auth = {"Authorization": "Bearer worker-tok", "Content-Type": "application/json"}

        code, body = self._request(
            f"{base}/run",
            method="POST",
            body=json.dumps({"args": ["classify", "eyJ4IjoxfQ", "req-slow"], "sync": True}).encode(),
            headers=auth,
        )
        self.assertEqual(code, 202)
        self.assertTrue(body["accepted"])
        self.assertEqual(body["status"], "queued")
        self.assertTrue(body["id"])
        self.assertFalse(finished.is_set())

        # Release the simulated lock: background job finishes cleanly.
        release.set()
        self.assertTrue(finished.wait(5.0))

    def test_sync_flag_is_ignored_for_long_running_commands(self):
        release = threading.Event()
        started: list[list[str]] = []

        def slow_runner(args: list[str], _cancel: threading.Event) -> int:
            started.append(args)
            release.wait(5.0)
            return 0

        base, _ = self._start_server(slow_runner, token="worker-tok", sync_timeout=2.0)
        auth = {"Authorization": "Bearer worker-tok", "Content-Type": "application/json"}

        long_commands = [
            [],
            ["sync", "0123456789abcdef01234567"],
            ["link", "transactions"],
            ["reconnect", "0123456789abcdef01234567"],
            ["migrate-finance"],
            ["register-webhooks"],
        ]
        try:
            for cmd_args in long_commands:
                with self.subTest(args=cmd_args):
                    t0 = time.monotonic()
                    code, body = self._request(
                        f"{base}/run",
                        method="POST",
                        body=json.dumps({"args": cmd_args, "sync": True}).encode(),
                        headers=auth,
                    )
                    elapsed = time.monotonic() - t0
                    self.assertEqual(code, 202)
                    self.assertTrue(body["accepted"])
                    self.assertEqual(body["status"], "queued")
                    # Must return immediately instead of waiting on sync_timeout.
                    self.assertLess(elapsed, 0.5)
        finally:
            release.set()

    def test_concurrent_sync_fast_mutations_serialize_safely(self):
        active = 0
        max_active = 0
        lock = threading.Lock()
        completed: list[str] = []

        def runner(args: list[str], _cancel: threading.Event) -> int:
            nonlocal active, max_active
            with lock:
                active += 1
                max_active = max(max_active, active)
            time.sleep(0.03)
            with lock:
                active -= 1
                completed.append(args[2])
            return 0

        base, _ = self._start_server(runner, token="worker-tok", sync_timeout=5.0)
        auth = {"Authorization": "Bearer worker-tok", "Content-Type": "application/json"}
        results: list[tuple[int, dict]] = []
        results_lock = threading.Lock()

        def call_one(req_id: str) -> None:
            res = self._request(
                f"{base}/run",
                method="POST",
                body=json.dumps({"args": ["classify", "eyJ4IjoxfQ", req_id], "sync": True}).encode(),
                headers=auth,
            )
            with results_lock:
                results.append(res)

        threads = [threading.Thread(target=call_one, args=(f"req-{i}",)) for i in range(4)]
        for t in threads:
            t.start()
        for t in threads:
            t.join(timeout=5.0)

        self.assertEqual(len(results), 4)
        for code, body in results:
            self.assertEqual(code, 200)
            self.assertEqual(body["status"], "saved")
        self.assertEqual(max_active, 1)
        self.assertEqual(set(completed), {"req-0", "req-1", "req-2", "req-3"})


def _generate_es256_jwk(kid: str = "kid-1", expired_at: int | None = None):
    private_key = ec.generate_private_key(ec.SECP256R1())
    jwk_dict = json.loads(jwt.algorithms.ECAlgorithm.to_jwk(private_key.public_key()))
    jwk_dict.update({"alg": "ES256", "kid": kid, "use": "sig", "expired_at": expired_at})
    return private_key, jwk_dict


def _sign_webhook(private_key, kid: str, raw_body: bytes, iat: int, alg: str = "ES256", body_sha_override: str | None = None) -> str:
    payload = {
        "iat": iat,
        "request_body_sha256": body_sha_override if body_sha_override is not None else hashlib.sha256(raw_body).hexdigest(),
    }
    return jwt.encode(payload, private_key, algorithm=alg, headers={"kid": kid})


class WebhookVerificationAndEndpointTests(unittest.TestCase):
    def test_verifier_validates_es256_jwt_caches_jwk_and_rejects_bad_signatures_iat_sha_and_expiry(self):
        now = [1_700_000_000.0]
        priv_good, jwk_good = _generate_es256_jwk("kid-good", expired_at=None)
        priv_other, _ = _generate_es256_jwk("kid-other", expired_at=None)
        _, jwk_expired = _generate_es256_jwk("kid-expired", expired_at=int(now[0]) - 10)
        priv_expiring, jwk_expiring = _generate_es256_jwk("kid-expiring", expired_at=int(now[0]) + 60)

        jwk_map = {
            "kid-good": jwk_good,
            "kid-expired": jwk_expired,
            "kid-expiring": jwk_expiring,
        }
        key_fetches: list[str] = []

        class FakePlaid:
            def call(self, endpoint, **kwargs):
                self.assertEqual_endpoint = endpoint
                assert endpoint == "/webhook_verification_key/get"
                kid = kwargs["key_id"]
                key_fetches.append(kid)
                if kid not in jwk_map:
                    from plaid_sync import PlaidError
                    raise PlaidError("INVALID_WEBHOOK_VERIFICATION_KEY_ID")
                return {"key": jwk_map[kid]}

        verifier = WebhookVerifier(client_provider=FakePlaid, clock=lambda: now[0])
        body = json.dumps({"webhook_type": "TRANSACTIONS", "webhook_code": "SYNC_UPDATES_AVAILABLE", "item_id": "item-1"}).encode()
        token = _sign_webhook(priv_good, "kid-good", body, int(now[0]))

        # First verification fetches JWK; second uses cached JWK.
        claims = verifier.verify(token, body)
        self.assertEqual(claims["request_body_sha256"], hashlib.sha256(body).hexdigest())
        verifier.verify(token, body)
        self.assertEqual(key_fetches, ["kid-good"])

        # SHA-256 mismatch (tampered body) -> rejected.
        with self.assertRaisesRegex(WebhookVerificationError, "digest mismatch"):
            verifier.verify(token, body + b" ")

        # Wrong EC signing key -> rejected.
        bad_sig = _sign_webhook(priv_other, "kid-good", body, int(now[0]))
        with self.assertRaisesRegex(WebhookVerificationError, "signature"):
            verifier.verify(bad_sig, body)

        # Wrong alg (HS256) -> rejected before fetching JWK.
        hs256_token = jwt.encode(
            {"iat": int(now[0]), "request_body_sha256": "abc"},
            "synthetic-hs256-test-key-32-bytes!",
            algorithm="HS256",
            headers={"kid": "kid-good"},
        )
        with self.assertRaisesRegex(WebhookVerificationError, "unsupported jwt alg"):
            verifier.verify(hs256_token, body)

        # Stale iat (> 5 min) and future iat (> 5 min) -> rejected.
        stale = _sign_webhook(priv_good, "kid-good", body, int(now[0]) - 301)
        with self.assertRaisesRegex(WebhookVerificationError, "iat"):
            verifier.verify(stale, body)
        future = _sign_webhook(priv_good, "kid-good", body, int(now[0]) + 301)
        with self.assertRaisesRegex(WebhookVerificationError, "iat"):
            verifier.verify(future, body)

        # Expired JWK rejected immediately and after cached key passes expired_at.
        expired_tok = _sign_webhook(priv_good, "kid-expired", body, int(now[0]))
        with self.assertRaisesRegex(WebhookVerificationError, "expired"):
            verifier.verify(expired_tok, body)

        expiring_tok = _sign_webhook(priv_expiring, "kid-expiring", body, int(now[0]))
        verifier.verify(expiring_tok, body)
        now[0] += 61.0
        expiring_tok_later = _sign_webhook(priv_expiring, "kid-expiring", body, int(now[0]))
        with self.assertRaisesRegex(WebhookVerificationError, "expired"):
            verifier.verify(expiring_tok_later, body)

        # Unknown kid rejected with 401-mappable WebhookVerificationError.
        unknown_tok = _sign_webhook(priv_good, "kid-does-not-exist", body, int(now[0]))
        with self.assertRaisesRegex(WebhookVerificationError, "unknown verification key"):
            verifier.verify(unknown_tok, body)

    def test_actionable_webhook_classification_and_debouncer_coalescing(self):
        for wtype, wcode, expected in (
            ("TRANSACTIONS", "SYNC_UPDATES_AVAILABLE", True),
            ("TRANSACTIONS", "DEFAULT_UPDATE", True),
            ("TRANSACTIONS", "INITIAL_UPDATE", True),
            ("TRANSACTIONS", "HISTORICAL_UPDATE", True),
            ("HOLDINGS", "DEFAULT_UPDATE", True),
            ("INVESTMENTS_TRANSACTIONS", "DEFAULT_UPDATE", True),
            ("LIABILITIES", "DEFAULT_UPDATE", True),
            ("ITEM", "ERROR", True),
            ("ITEM", "PENDING_EXPIRATION", True),
            ("ITEM", "LOGIN_REPAIRED", True),
            ("TRANSACTIONS", "TRANSACTIONS_REMOVED", False),
            ("ASSETS", "PRODUCT_READY", False),
            ("ITEM", "WEBHOOK_UPDATE_ACKNOWLEDGED", False),
        ):
            self.assertEqual(is_actionable_webhook(wtype, wcode), expected, (wtype, wcode))

        dispatched: list[list[str]] = []
        fired = threading.Event()

        def dispatch(args: list[str]) -> str:
            dispatched.append(args)
            fired.set()
            return "task-1"

        debouncer = WebhookSyncDebouncer(dispatch, debounce_seconds=0.05)
        self.addCleanup(debouncer.close)
        key_a = connection_key_for_item("item-alpha")
        self.assertTrue(debouncer.schedule(key_a))
        # Second and third webhooks within debounce window coalesce into one run.
        self.assertFalse(debouncer.schedule(key_a))
        self.assertTrue(fired.wait(2.0))
        self.assertEqual(dispatched, [["sync", key_a]])

        # Burst across multiple items coalesces into one full sync [].
        fired.clear()
        dispatched.clear()
        debouncer.schedule(key_a)
        debouncer.schedule(connection_key_for_item("item-beta"))
        self.assertTrue(fired.wait(2.0))
        self.assertEqual(dispatched, [[]])

    def test_webhook_http_endpoint_enforces_auth_verifies_jwt_ignores_non_actionable_and_debounces(self):
        priv, jwk_dict = _generate_es256_jwk("kid-live")
        now_ts = int(time.time())
        verifier = WebhookVerifier(
            client_provider=lambda: type("C", (), {"call": lambda self, ep, **kw: {"key": jwk_dict}})(),
            clock=lambda: float(now_ts),
        )
        ran: list[list[str]] = []
        fired = threading.Event()

        def runner(args: list[str], _cancel: threading.Event) -> int:
            ran.append(args)
            fired.set()
            return 0

        dispatcher = WorkerDispatcher(runner=runner)
        debouncer = WebhookSyncDebouncer(dispatcher.dispatch, debounce_seconds=0.05)
        server = create_server(
            host="127.0.0.1",
            port=0,
            dispatcher=dispatcher,
            token_provider=lambda: "worker-secret",
            webhook_verifier=verifier,
            webhook_debouncer=debouncer,
        )
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        base = f"http://127.0.0.1:{server.server_address[1]}"

        def post(raw: bytes, headers: dict[str, str]):
            req = Request(f"{base}/webhook", data=raw, method="POST", headers=headers)
            try:
                with urlopen(req, timeout=5) as resp:
                    return resp.status, json.loads(resp.read().decode("utf-8"))
            except HTTPError as err:
                return err.code, json.loads(err.read().decode("utf-8"))

        actionable_body = json.dumps({
            "webhook_type": "TRANSACTIONS",
            "webhook_code": "SYNC_UPDATES_AVAILABLE",
            "item_id": "plaid-item-secret-123",
        }).encode()
        sig = _sign_webhook(priv, "kid-live", actionable_body, now_ts)

        # Missing Bearer token -> 401.
        code, _ = post(actionable_body, {"Plaid-Verification": sig, "Content-Type": "application/json"})
        self.assertEqual(code, 401)

        # Missing Plaid-Verification -> 401.
        code, _ = post(actionable_body, {"Authorization": "Bearer worker-secret", "Content-Type": "application/json"})
        self.assertEqual(code, 401)

        # Tampered body -> 401 and logs only failure reason, never raw body or item_id.
        with self.assertLogs(level="WARNING") as logs:
            code, _ = post(
                actionable_body + b" ",
                {"Authorization": "Bearer worker-secret", "Plaid-Verification": sig, "Content-Type": "application/json"},
            )
        self.assertEqual(code, 401)
        self.assertFalse(any("plaid-item-secret-123" in line for line in logs.output))

        # Non-actionable webhook -> 200 {"ok": true, "ignored": true}, does not trigger sync.
        ignored_body = json.dumps({"webhook_type": "ITEM", "webhook_code": "WEBHOOK_UPDATE_ACKNOWLEDGED", "item_id": "x"}).encode()
        ignored_sig = _sign_webhook(priv, "kid-live", ignored_body, now_ts)
        code, resp = post(
            ignored_body,
            {"Authorization": "Bearer worker-secret", "Plaid-Verification": ignored_sig, "Content-Type": "application/json"},
        )
        self.assertEqual((code, resp), (200, {"ok": True, "ignored": True}))
        self.assertFalse(fired.wait(0.15))

        # Actionable webhooks burst -> both return 200 {"ok": true}, coalesced into 1 targeted sync!
        for _ in range(2):
            code, resp = post(
                actionable_body,
                {"Authorization": "Bearer worker-secret", "Plaid-Verification": sig, "Content-Type": "application/json"},
            )
            self.assertEqual((code, resp), (200, {"ok": True}))
        self.assertTrue(fired.wait(2.0))
        self.assertEqual(ran, [["sync", connection_key_for_item("plaid-item-secret-123")]])


if __name__ == "__main__":
    unittest.main()
