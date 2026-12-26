import json
import io
from copy import deepcopy
from pathlib import Path
import stat
import tempfile
import unittest
from unittest.mock import patch
from urllib.error import HTTPError, URLError

from analyze import DataError
from dashboard import render
from plaid_sync import (Client, NoRedirect, PlaidError, connect, dashboard_data, investment_activity,
                        locked, main, read_state, save_state, sync_all, sync_item, sync_transactions)


def transaction(identity, amount=10, pending=False, pending_id=None):
    return {"transaction_id": identity, "account_id": "account-private-id",
            "date": "2026-01-01", "name": "Synthetic merchant", "amount": amount,
            "iso_currency_code": "USD", "pending": pending, "pending_transaction_id": pending_id}


def page(added=(), modified=(), removed=(), cursor="next", more=False):
    return {"added": list(added), "modified": list(modified),
            "removed": [{"transaction_id": identity} for identity in removed],
            "next_cursor": cursor, "has_more": more,
            "transactions_update_status": "HISTORICAL_UPDATE_COMPLETE"}


ACCOUNT = {"account_id": "account-private-id", "name": "Synthetic checking",
           "type": "depository", "subtype": "checking", "mask": "1234",
           "balances": {"current": 100, "available": None, "iso_currency_code": "USD"}}


class FakeClient:
    def __init__(self, responses):
        self.responses = list(responses)
        self.calls = []

    def call(self, endpoint, **kwargs):
        self.calls.append((endpoint, kwargs))
        if not self.responses:
            raise AssertionError("Unexpected API request")
        response = self.responses.pop(0)
        if isinstance(response, Exception):
            raise response
        return response


class FakeSecrets:
    def __init__(self, **values):
        self.values = values

    def set(self, key, value):
        self.values[key] = value

    def get(self, key):
        return self.values[key]

    def delete(self, key):
        self.values.pop(key, None)


class TransactionsTests(unittest.TestCase):
    def test_pagination_modified_removed_and_pending_replacement(self):
        old = {"cursor": "old", "transactions": {
            "pending": transaction("pending", pending=True),
            "remove": transaction("remove"), "modify": transaction("modify")}}
        client = FakeClient([
            page([transaction("posted", pending_id="pending")],
                 [transaction("modify", 25)], cursor="page2", more=True),
            page(removed=["remove"], cursor="done")])
        rows, cursor, status = sync_transactions(client, "secret", old)
        self.assertEqual(set(rows), {"posted", "modify"})
        self.assertEqual(rows["modify"]["amount"], 25)
        self.assertEqual(cursor, "done")
        self.assertEqual(status, "HISTORICAL_UPDATE_COMPLETE")
        self.assertEqual([kwargs["cursor"] for _, kwargs in client.calls], ["old", "page2"])
        self.assertIn("pending", old["transactions"])
        self.assertEqual(old["transactions"]["modify"]["amount"], 10)

    def test_pagination_mutation_restarts_from_original_cursor_and_state(self):
        client = FakeClient([page([transaction("discard")], more=True),
                             PlaidError("TRANSACTIONS_SYNC_MUTATION_DURING_PAGINATION"),
                             page([transaction("keep")], cursor="complete")])
        rows, cursor, _ = sync_transactions(client, "secret", {"cursor": "original"})
        self.assertEqual(set(rows), {"keep"})
        self.assertEqual(cursor, "complete")
        self.assertEqual(client.calls[2][1]["cursor"], "original")

    def test_mutation_retries_are_bounded(self):
        client = FakeClient([PlaidError("TRANSACTIONS_SYNC_MUTATION_DURING_PAGINATION")] * 3)
        with self.assertRaises(PlaidError):
            sync_transactions(client, "secret", {})
        self.assertEqual(len(client.calls), 3)

    def test_pagination_cannot_loop(self):
        client = FakeClient([page(cursor="old", more=True)])
        with self.assertRaisesRegex(DataError, "did not advance"):
            sync_transactions(client, "secret", {"cursor": "old"})

    def test_idempotent_replay(self):
        old = {"transactions": {"one": transaction("one")}}
        rows, _, _ = sync_transactions(FakeClient([page([transaction("one")])]), "secret", old)
        self.assertEqual(rows, old["transactions"])

    def test_initial_empty_response_is_not_fabricated_history(self):
        response = page(cursor="")
        response["transactions_update_status"] = "NOT_READY"
        rows, cursor, status = sync_transactions(FakeClient([response]), "secret", {})
        self.assertEqual((rows, cursor, status), ({}, "", "NOT_READY"))


class InvestmentTests(unittest.TestCase):
    def test_investment_pagination(self):
        client = FakeClient([
            {"total_investment_transactions": 2, "investment_transactions": [{"investment_transaction_id": "a"}]},
            {"total_investment_transactions": 2, "investment_transactions": [{"investment_transaction_id": "b"}]}])
        result = investment_activity(client, "secret")
        self.assertEqual(len(result["rows"]), 2)
        self.assertEqual(client.calls[1][1]["options"]["offset"], 1)
        self.assertLess(result["start_date"], result["end_date"])

    def test_changed_total_is_not_persisted_as_complete(self):
        client = FakeClient([
            {"total_investment_transactions": 2, "investment_transactions": [{"investment_transaction_id": "a"}]},
            {"total_investment_transactions": 3, "investment_transactions": []}])
        with self.assertRaisesRegex(DataError, "changed"):
            investment_activity(client, "secret")

    def test_investments_only_does_not_require_transactions_product(self):
        client = FakeClient([{"accounts": [ACCOUNT]},
                             {"accounts": [ACCOUNT], "holdings": [], "securities": []},
                             {"total_investment_transactions": 0, "investment_transactions": []}])
        result = sync_item(client, "secret", {"products": ["investments"]})
        self.assertEqual([endpoint for endpoint, _ in client.calls],
                         ["/accounts/get", "/investments/holdings/get", "/investments/transactions/get"])
        self.assertTrue(result["last_success"])
        self.assertEqual(result["holdings"], [])


class PersistenceTests(unittest.TestCase):
    def setUp(self):
        self.folder = tempfile.TemporaryDirectory()
        self.addCleanup(self.folder.cleanup)
        self.root = Path(self.folder.name)
        self.state = read_state(self.root, "sandbox")
        self.state["items"]["test"] = {
            "institution": "Synthetic institution", "products": ["transactions"],
            "accounts": [ACCOUNT], "transactions": {"old": transaction("old")},
            "cursor": "original", "last_success": "2026-01-01T00:00:00+00:00", "error": None}
        self.secrets = FakeSecrets(**{"item-test": "access-sandbox-secret"})

    def test_failed_page_keeps_previous_cursor_balances_and_timestamp(self):
        client = FakeClient([{"accounts": []}, page([transaction("new")], more=True),
                             PlaidError("ITEM_LOGIN_REQUIRED")])
        with patch("sys.stderr"):
            self.assertFalse(sync_all(client, self.secrets, self.root, self.state))
        item = read_state(self.root, "sandbox")["items"]["test"]
        self.assertEqual(item["cursor"], "original")
        self.assertEqual(item["accounts"], [ACCOUNT])
        self.assertEqual(set(item["transactions"]), {"old"})
        self.assertEqual(item["last_success"], "2026-01-01T00:00:00+00:00")
        self.assertEqual(item["error"], "ITEM_LOGIN_REQUIRED")
        self.assertTrue(item["last_attempt"])

    def test_success_is_private_and_secret_free(self):
        client = FakeClient([{"accounts": [ACCOUNT]}, page([transaction("new")])])
        self.assertTrue(sync_all(client, self.secrets, self.root, self.state))
        path = self.root / "plaid/sandbox/state.json"
        self.assertEqual(stat.S_IMODE(path.stat().st_mode), 0o600)
        self.assertEqual(stat.S_IMODE(path.parent.stat().st_mode), 0o700)
        self.assertNotIn("access-sandbox-secret", path.read_text())
        self.assertEqual(read_state(self.root, "production")["items"], {})

    def test_partial_failure_does_not_prevent_other_connections_syncing(self):
        self.state["items"]["second"] = {
            "institution": "Other", "products": ["transactions"], "accounts": []}
        self.secrets.set("item-second", "other-secret")
        client = FakeClient([PlaidError("PRODUCT_NOT_READY"), {"accounts": [ACCOUNT]}, page()])
        with patch("sys.stderr"):
            self.assertFalse(sync_all(client, self.secrets, self.root, self.state))
        self.assertTrue(self.state["items"]["second"]["last_success"])
        self.assertEqual(self.state["items"]["test"]["cursor"], "original")

    def test_invalid_amount_does_not_advance_cursor_or_replace_good_cache(self):
        for value in ("not-money", True, float("inf")):
            with self.subTest(value=value):
                client = FakeClient([{"accounts": [ACCOUNT]}, page([transaction("bad", value)])])
                with patch("sys.stderr"):
                    self.assertFalse(sync_all(client, self.secrets, self.root, self.state))
                saved = read_state(self.root, "sandbox")["items"]["test"]
                self.assertEqual(saved["cursor"], "original")
                self.assertNotIn("bad", saved["transactions"])
                self.assertIn("invalid numeric value", saved["error"])

    def test_investment_failure_does_not_commit_successful_transaction_cursor(self):
        self.state["items"]["test"]["products"].append("investments")
        client = FakeClient([{"accounts": [ACCOUNT]}, page([transaction("new")]),
                             PlaidError("PRODUCT_NOT_READY")])
        with patch("sys.stderr"):
            self.assertFalse(sync_all(client, self.secrets, self.root, self.state))
        saved = read_state(self.root, "sandbox")["items"]["test"]
        self.assertEqual(saved["cursor"], "original")
        self.assertNotIn("new", saved["transactions"])

    def test_display_is_allowlisted_separate_and_preserves_unknowns(self):
        self.state["items"]["test"]["unexpected_secret"] = "never-include-me"
        save_state(self.root, self.state)
        production = read_state(self.root, "production")
        production["items"] = self.state["items"]
        save_state(self.root, production)
        data = dashboard_data(self.root)
        self.assertEqual([item["environment"] for item in data], ["sandbox", "production"])
        self.assertIsNone(data[0]["accounts"][0]["available"])
        self.assertIsNone(data[0]["accounts"][0]["balance_as_of"])
        encoded = json.dumps(data)
        for private in ("account-private-id", "1234", "never-include-me"):
            self.assertNotIn(private, encoded)

    def test_no_connections_is_optional(self):
        self.assertEqual(dashboard_data(self.root), [])

    def test_html_limit_does_not_discard_persisted_transactions_or_currencies(self):
        item = self.state["items"]["test"]
        item["transactions"] = {str(i): transaction(str(i)) for i in range(205)}
        item["accounts"] = [deepcopy(ACCOUNT)]
        item["accounts"][0]["balances"]["iso_currency_code"] = "EUR"
        save_state(self.root, self.state)
        display = dashboard_data(self.root)[0]
        self.assertEqual(display["transaction_count"], 205)
        self.assertEqual(len(display["transactions"]), 200)
        self.assertEqual(display["accounts"][0]["currency"], "EUR")
        self.assertEqual(len(read_state(self.root, "sandbox")["items"]["test"]["transactions"]), 205)

    def test_corrupt_state_and_wrong_environment_fail(self):
        self.state["version"] = 2
        save_state(self.root, self.state)
        with self.assertRaises(DataError):
            dashboard_data(self.root)
        with self.assertRaises(DataError):
            read_state(self.root, "../production")

    def test_lock_prevents_overlapping_writers(self):
        with locked(self.root):
            with self.assertRaisesRegex(DataError, "Another Plaid"):
                with locked(self.root):
                    self.fail("Acquired duplicate lock")

    def test_hosted_link_exchange_keeps_tokens_out_of_files(self):
        client = FakeClient([
            {"hosted_link_url": "https://secure.plaid.com/hl/synthetic", "link_token": "link-secret",
             "expiration": "2026-01-01T00:30:00Z"},
            {"link_sessions": [{"results": {"item_add_results": [
                {"public_token": "public-secret", "institution": {"name": "Example"}}]}}]},
            {"item_id": "private-item", "access_token": "access-secret"}])
        with patch("plaid_sync.webbrowser.open", return_value=True), patch("builtins.print"):
            connect(client, self.secrets, self.root, self.state, ["investments"], False)
        self.assertEqual(client.calls[0][1]["products"], ["investments"])
        self.assertNotIn("transactions", client.calls[0][1])
        self.assertIsNone(self.state["pending"])
        self.assertIn("access-secret", self.secrets.values.values())
        saved = (self.root / "plaid/sandbox/state.json").read_text()
        for token in ("access-secret", "public-secret", "link-secret", "private-item"):
            self.assertNotIn(token, saved)

    def test_link_host_is_validated_before_opening_browser(self):
        client = FakeClient([{"hosted_link_url": "https://evil.example/"}])
        with patch("plaid_sync.webbrowser.open") as browser:
            with self.assertRaisesRegex(DataError, "unexpected"):
                connect(client, self.secrets, self.root, self.state, ["transactions"], False)
            browser.assert_not_called()

    def test_resume_uses_existing_link_instead_of_creating_another_item(self):
        self.state["pending"] = {"products": ["transactions"], "expiration": "2026-01-01T00:30:00Z"}
        self.secrets.set("link", "existing-link")
        self.secrets.set("link-url", "https://secure.plaid.com/hl/synthetic")
        client = FakeClient([
            {"link_sessions": [{"results": {"item_add_results": [
                {"public_token": "public-secret", "institution": {"name": "Example"}}]}}]},
            {"item_id": "private-item", "access_token": "access-secret"}])
        with patch("plaid_sync.webbrowser.open", return_value=True), patch("builtins.print"):
            connect(client, self.secrets, self.root, self.state, ["investments"], True)
        self.assertEqual(client.calls[0], ("/link/token/get", {"link_token": "existing-link"}))
        added = next(item for key, item in self.state["items"].items() if key != "test")
        self.assertEqual(added["products"], ["transactions"])

    def test_disconnect_revokes_remote_item_and_removes_local_data_and_key(self):
        save_state(self.root, self.state)
        client = FakeClient([{}])
        with patch("sys.argv", ["plaid_sync.py", "--private-root", str(self.root), "disconnect", "test"]), \
                patch("plaid_sync.Keychain", return_value=self.secrets), \
                patch("plaid_sync.Client", return_value=client), \
                patch("plaid_sync.rebuild") as rebuild, patch("builtins.print"):
            self.secrets.set("client-id", "synthetic-id")
            self.secrets.set("secret", "synthetic-secret")
            self.assertEqual(main(), 0)
        self.assertEqual(client.calls, [("/item/remove", {"access_token": "access-sandbox-secret"})])
        self.assertEqual(read_state(self.root, "sandbox")["items"], {})
        self.assertNotIn("item-test", self.secrets.values)
        rebuild.assert_called_once_with(self.root)

    def test_render_escapes_plaid_text_and_has_no_external_script(self):
        html = render({"plaid": [{"institution": "</script><script>alert(1)</script>"}]})
        self.assertNotIn("</script><script>alert(1)</script>", html)
        self.assertNotIn('<script src="https:', html)
        self.assertIn("SANDBOX / SYNTHETIC DATA", html)
        self.assertIn('id="tab-connections"', html)


class ApiTests(unittest.TestCase):
    def test_error_message_cannot_echo_sensitive_raw_response(self):
        self.assertEqual(str(PlaidError("bad secret contents", "secret with spaces")), "API_ERROR")

    def test_environment_cannot_change_api_host(self):
        with self.assertRaises(DataError):
            Client("evil.example", "id", "secret")

    def test_api_errors_omit_response_message_and_secrets(self):
        body = io.BytesIO(json.dumps({"error_code": "ITEM_LOGIN_REQUIRED",
                                      "request_id": "safe-request",
                                      "error_message": "secret should never be displayed"}).encode())
        client = Client("sandbox", "id", "secret")
        with patch.object(client.opener, "open",
                          side_effect=HTTPError(client.base, 400, "Bad Request", {}, body)):
            with self.assertRaisesRegex(PlaidError, r"^ITEM_LOGIN_REQUIRED \(request safe-request\)$"):
                client.call("/accounts/get", access_token="private-token")

    def test_network_failures_do_not_echo_request(self):
        client = Client("sandbox", "id", "secret")
        with patch.object(client.opener, "open", side_effect=URLError("private-token")):
            with self.assertRaisesRegex(PlaidError, "^NETWORK_ERROR$"):
                client.call("/accounts/get")

    def test_redirects_cannot_forward_credentials(self):
        with self.assertRaisesRegex(PlaidError, "UNEXPECTED_REDIRECT"):
            NoRedirect().redirect_request(None, None, 307, "", {}, "https://other.example")


if __name__ == "__main__":
    unittest.main()
