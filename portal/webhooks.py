"""Plaid webhook cryptographic verification (ES256 JWT) and debounced background sync."""

from __future__ import annotations

import hashlib
import hmac
import logging
import math
import threading
import time
from typing import Any, Callable

import jwt
from jwt import InvalidTokenError

from plaid_sync import PlaidError


MAX_VERIFICATION_HEADER_LEN = 8192
MAX_KID_LEN = 128
DEFAULT_IAT_SKEW_SECONDS = 300.0
DEFAULT_KEY_CACHE_TTL_SECONDS = 3600.0
DEFAULT_MAX_CACHED_KEYS = 64
DEFAULT_DEBOUNCE_SECONDS = 25.0

ACTIONABLE_WEBHOOKS: dict[str, frozenset[str]] = {
    "TRANSACTIONS": frozenset({
        "SYNC_UPDATES_AVAILABLE",
        "DEFAULT_UPDATE",
        "INITIAL_UPDATE",
        "HISTORICAL_UPDATE",
    }),
    "HOLDINGS": frozenset({"DEFAULT_UPDATE"}),
    "INVESTMENTS_TRANSACTIONS": frozenset({"DEFAULT_UPDATE"}),
    "LIABILITIES": frozenset({"DEFAULT_UPDATE"}),
    "ITEM": frozenset({"ERROR", "PENDING_EXPIRATION", "LOGIN_REPAIRED"}),
}


class WebhookVerificationError(ValueError):
    """Raised when a Plaid webhook fails cryptographic or replay verification."""

    def __init__(self, reason: str):
        self.reason = reason
        super().__init__(reason)


class WebhookUnavailableError(RuntimeError):
    """Raised when Plaid verification keys cannot be fetched due to a transient error."""


def is_actionable_webhook(webhook_type: Any, webhook_code: Any) -> bool:
    if not isinstance(webhook_type, str) or not isinstance(webhook_code, str):
        return False
    codes = ACTIONABLE_WEBHOOKS.get(webhook_type.upper())
    return codes is not None and webhook_code.upper() in codes


def connection_key_for_item(item_id: str) -> str:
    return hashlib.sha256(item_id.encode("utf-8")).hexdigest()[:24]


class WebhookVerifier:
    """Verifies Plaid-Verification ES256 JWTs and request body SHA-256 digests."""

    def __init__(
        self,
        client_provider: Callable[[], Any],
        clock: Callable[[], float] = time.time,
        max_iat_skew_seconds: float = DEFAULT_IAT_SKEW_SECONDS,
        key_cache_ttl_seconds: float = DEFAULT_KEY_CACHE_TTL_SECONDS,
        max_cached_keys: int = DEFAULT_MAX_CACHED_KEYS,
    ):
        self._client_provider = client_provider
        self._clock = clock
        self._max_iat_skew = float(max_iat_skew_seconds)
        self._key_cache_ttl = float(key_cache_ttl_seconds)
        self._max_cached_keys = max(1, int(max_cached_keys))
        self._lock = threading.Lock()
        # kid -> (public_key, expired_at_or_none, cache_until)
        self._keys: dict[str, tuple[Any, float | None, float]] = {}

    def _get_public_key(self, kid: str, now: float) -> Any:
        with self._lock:
            cached = self._keys.get(kid)
            if cached is not None:
                public_key, expired_at, cache_until = cached
                if expired_at is not None and now >= expired_at:
                    self._keys.pop(kid, None)
                    raise WebhookVerificationError("verification key expired")
                if now < cache_until:
                    return public_key
                self._keys.pop(kid, None)

        try:
            client = self._client_provider()
            response = client.call("/webhook_verification_key/get", key_id=kid)
        except PlaidError as error:
            if error.code in ("INVALID_WEBHOOK_VERIFICATION_KEY_ID", "INVALID_INPUT", "INVALID_REQUEST"):
                raise WebhookVerificationError("unknown verification key") from None
            raise WebhookUnavailableError("plaid verification key lookup failed") from error
        except Exception as error:
            raise WebhookUnavailableError("verification key lookup unavailable") from error

        key_data = response.get("key") if isinstance(response, dict) else None
        if not isinstance(key_data, dict):
            raise WebhookVerificationError("malformed verification key response")

        expired_at_raw = key_data.get("expired_at")
        expired_at: float | None = None
        if expired_at_raw is not None:
            if isinstance(expired_at_raw, bool) or not isinstance(expired_at_raw, (int, float)) or not math.isfinite(expired_at_raw):
                raise WebhookVerificationError("invalid key expiration")
            expired_at = float(expired_at_raw)
            if now >= expired_at:
                raise WebhookVerificationError("verification key expired")

        if key_data.get("alg") != "ES256" or key_data.get("kty") != "EC" or key_data.get("crv") != "P-256":
            raise WebhookVerificationError("unsupported verification key algorithm")

        try:
            public_key = jwt.PyJWK.from_dict(key_data).key
        except Exception:
            raise WebhookVerificationError("unusable verification key") from None

        cache_until = now + self._key_cache_ttl
        if expired_at is not None:
            cache_until = min(cache_until, expired_at)

        with self._lock:
            if len(self._keys) >= self._max_cached_keys and kid not in self._keys:
                oldest_kid = next(iter(self._keys))
                self._keys.pop(oldest_kid, None)
            self._keys[kid] = (public_key, expired_at, cache_until)
        return public_key

    def verify(self, signed_jwt: str, raw_body: bytes) -> dict[str, Any]:
        if not isinstance(signed_jwt, str) or not signed_jwt.strip() or len(signed_jwt) > MAX_VERIFICATION_HEADER_LEN:
            raise WebhookVerificationError("missing or oversized verification header")
        token = signed_jwt.strip()

        try:
            header = jwt.get_unverified_header(token)
        except InvalidTokenError:
            raise WebhookVerificationError("malformed jwt header") from None

        if not isinstance(header, dict) or header.get("alg") != "ES256":
            raise WebhookVerificationError("unsupported jwt alg")
        kid = header.get("kid")
        if not isinstance(kid, str) or not (1 <= len(kid) <= MAX_KID_LEN):
            raise WebhookVerificationError("missing or invalid jwt kid")

        now = self._clock()
        public_key = self._get_public_key(kid, now)

        try:
            claims = jwt.decode(
                token,
                public_key,
                algorithms=["ES256"],
                options={
                    "require": ["iat", "request_body_sha256"],
                    "verify_aud": False,
                    "verify_exp": False,
                    "verify_iat": False,
                    "verify_nbf": False,
                },
            )
        except InvalidTokenError:
            raise WebhookVerificationError("invalid jwt signature or claims") from None

        iat = claims.get("iat")
        if isinstance(iat, bool) or not isinstance(iat, (int, float)) or not math.isfinite(iat):
            raise WebhookVerificationError("invalid iat claim")
        if abs(now - float(iat)) > self._max_iat_skew:
            raise WebhookVerificationError("iat outside allowed window")

        claimed_sha256 = claims.get("request_body_sha256")
        if not isinstance(claimed_sha256, str) or not claimed_sha256:
            raise WebhookVerificationError("missing request_body_sha256 claim")
        actual_sha256 = hashlib.sha256(raw_body).hexdigest()
        if not hmac.compare_digest(claimed_sha256, actual_sha256):
            raise WebhookVerificationError("request body digest mismatch")

        return claims


class WebhookSyncDebouncer:
    """Coalesces bursts of Plaid webhooks into a single background worker sync."""

    def __init__(
        self,
        dispatch: Callable[[list[str]], str],
        debounce_seconds: float = DEFAULT_DEBOUNCE_SECONDS,
    ):
        self._dispatch = dispatch
        self._debounce_seconds = max(0.0, float(debounce_seconds))
        self._lock = threading.Lock()
        self._timer: threading.Timer | None = None
        self._pending_keys: set[str] = set()
        self._sync_all = False
        self._closed = False

    def schedule(self, connection_key: str | None = None) -> bool:
        """Schedule a debounced sync; returns True if a new timer was armed, False if coalesced."""
        with self._lock:
            if self._closed:
                return False
            if connection_key is None:
                self._sync_all = True
            else:
                self._pending_keys.add(connection_key)
            if self._timer is not None:
                return False
            timer = threading.Timer(self._debounce_seconds, self._fire)
            timer.daemon = True
            self._timer = timer
            timer.start()
            return True

    def _fire(self) -> None:
        with self._lock:
            self._timer = None
            if self._closed:
                self._pending_keys.clear()
                self._sync_all = False
                return
            sync_all = self._sync_all
            keys = set(self._pending_keys)
            self._pending_keys.clear()
            self._sync_all = False

        args = ["sync", next(iter(keys))] if (not sync_all and len(keys) == 1) else []
        try:
            self._dispatch(args)
        except Exception as error:
            logging.error("Debounced webhook sync dispatch failed: %s", type(error).__name__)

    def close(self) -> None:
        with self._lock:
            self._closed = True
            if self._timer is not None:
                self._timer.cancel()
                self._timer = None
            self._pending_keys.clear()
            self._sync_all = False
