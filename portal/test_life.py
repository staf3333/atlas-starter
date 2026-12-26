import base64
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from azure.core.exceptions import ResourceExistsError

from portal import life, worker
from portal.storage import LocalPublication
from portal.test_focus import FakeBlob, encode_payload

FIXTURE = Path(__file__).parent / "web/tests/fixtures/life-parity.json"
STAMP = "2026-12-14T12:00:00+00:00"


class LifeBlobs:
    def __init__(self, blob):
        self.blob = blob

    def get_blob_client(self, container, name):
        assert (container, name) == ("finance-state", "life-state.json")
        return self.blob


class Ops:
    """Builds operations with unique request ids."""

    def __init__(self):
        self.count = 0

    def __call__(self, action, **fields):
        self.count += 1
        return {"request_id": f"req-{self.count:04d}", "action": action, **fields}


def task(task_id="task-0001", branch_id="branch-gym", **overrides):
    return {"id": task_id, "branch_id": branch_id, "title": "Squat session", "done": False,
            "completed_date": None, "due_date": None, "is_milestone": False, "order": 0,
            "created_at": STAMP, **overrides}


def branch(state, branch_id="branch-gym"):
    return next(b for b in state["branches"] if b["id"] == branch_id)


class LifeStateTests(unittest.TestCase):
    def setUp(self):
        self.op = Ops()

    def apply(self, state, *ops):
        updated, ok = life.apply_ops(state, list(ops), STAMP)
        self.assertTrue(ok, updated["failures"])
        return updated

    def test_validation_rejects_malformed_operations(self):
        bad = [
            self.op("upsert_task", task=task(done=True)),  # done without a completion date
            self.op("upsert_task", task=task(due_date="2026-02-30")),
            self.op("upsert_task", task=task(title="  ")),
            self.op("upsert_root", root={**life.DEFAULT_ROOTS[0], "target_per_week": 8}),
            self.op("upsert_branch", branch={**life.DEFAULT_BRANCHES[0], "portal_href": "javascript:alert(1)"}),
            self.op("upsert_branch", branch={**life.DEFAULT_BRANCHES[0], "portal_href": "//evil.example"}),
            self.op("upsert_branch", branch={**life.DEFAULT_BRANCHES[0], "color": "url(x)"}),
            self.op("set_top3", top3=[{"task_id": f"task-{n:03d}"} for n in range(4)]),
            self.op("set_top3", top3=[{"task_id": None}]),
            self.op("set_top3", top3=[{"task_id": "task-0001"}, {"task_id": "task-0001"}]),
            self.op("set_daily_top3", top3=[{"task_id": f"task-{n:03d}"} for n in range(4)]),
            self.op("set_daily_top3", top3=[{"task_id": None}]),
            self.op("set_daily_top3", top3=[{"task_id": "task-0001"}, {"task_id": "task-0001"}]),
            self.op("reorder_branches", ids=["branch-gym", "branch-gym"]),
            self.op("water_branch", id="branch-gym"),
            {"request_id": "x", "action": "delete_task", "id": "task-0001"},
        ]
        for op in bad:
            with self.subTest(op=op), self.assertRaises(ValueError):
                life.validate_op(op)

    def test_batches_are_bounded(self):
        delete = self.op("delete_task", id="task-0001")
        with self.assertRaises(ValueError):
            life.validate_batch({"ops": []})
        with self.assertRaises(ValueError):
            life.validate_batch({"ops": [delete] * (life.MAX_OPS + 1)})
        padded = base64.urlsafe_b64encode(json.dumps({"ops": [delete], "x": "y" * 32000}).encode()).decode()
        self.assertLess(len(padded), life.MAX_WORKER_ARG_CHARS)
        with self.assertRaisesRegex(ValueError, "size"):
            life.decode_batch(padded)
        with self.assertRaisesRegex(ValueError, "size"):
            life.decode_batch("A" * (life.MAX_WORKER_ARG_CHARS + 1))
        with self.assertRaisesRegex(ValueError, "Unreadable"):
            life.decode_batch("bm90LWpzb24")

    def test_replayed_request_is_ignored_and_rejected_op_does_not_block_batch(self):
        add = self.op("upsert_task", task=task())
        state = self.apply(None, add)
        replay = {**add, "task": task(title="Changed")}
        self.assertEqual(self.apply(state, replay)["tasks"][0]["title"], "Squat session")

        orphan = self.op("upsert_task", task=task("task-0002", "branch-gone"))
        good = self.op("upsert_task", task=task("task-0003"))
        state, ok = life.apply_ops(state, [orphan, good], STAMP)
        self.assertFalse(ok)
        self.assertEqual([t["id"] for t in state["tasks"]], ["task-0001", "task-0003"])
        self.assertEqual([f["request_id"] for f in state["failures"]], [orphan["request_id"]])
        self.assertNotIn(orphan["request_id"], state["receipts"])

    def test_completing_and_undoing_a_task_moves_last_touched_and_linked_priority(self):
        linked = {"task_id": "task-0001"}
        state = self.apply(None, self.op("upsert_task", task=task()), self.op("set_top3", top3=[linked]),
                           self.op("complete_task", id="task-0001", done=True, date="2026-12-14"))
        self.assertEqual(branch(state)["last_touched"], "2026-12-14")
        self.assertEqual(state["top3"], [{"task_id": "task-0001"}])
        self.assertTrue(state["tasks"][0]["done"])
        state = self.apply(state, self.op("toggle_top3", id="task-0001", done=False, date="2026-12-14"))
        self.assertFalse(state["tasks"][0]["done"])
        self.assertIsNone(state["tasks"][0]["completed_date"])
        self.assertIsNone(branch(state)["last_touched"])

    def test_reorder_keeps_records_the_client_had_not_seen(self):
        state = self.apply(None, *[self.op("upsert_task", task=task(f"task-000{n}")) for n in (1, 2, 3)])
        state = self.apply(state, self.op("reorder_tasks", branch_id="branch-gym", ids=["task-0002", "task-0001"]))
        self.assertEqual([t["id"] for t in state["tasks"]], ["task-0002", "task-0001", "task-0003"])

    def test_deleting_a_branch_or_task_cascades_out_of_top3(self):
        person = {"id": "person-01", "name": "Sam", "direction": "reach_out", "branch_id": "branch-gym", "topic": "",
                  "follow_up_date": "2026-12-15", "done": False, "completed_date": None}
        top = {"task_id": "task-0001"}
        state = self.apply(None, self.op("upsert_task", task=task()), self.op("upsert_person", person=person),
                           self.op("set_top3", top3=[top]), self.op("delete_branch", id="branch-gym"))
        self.assertEqual(state["tasks"], [])
        self.assertIsNone(state["people"][0]["branch_id"])
        self.assertEqual(state["top3"], [])
        self.assertNotIn("branch-gym", json.dumps(state["roots"]))

        state2 = self.apply(None, self.op("upsert_task", task=task("task-0001")),
                            self.op("upsert_task", task=task("task-0002")),
                            self.op("set_top3", top3=[{"task_id": "task-0001"}, {"task_id": "task-0002"}]),
                            self.op("set_daily_top3", top3=[{"task_id": "task-0001"}, {"task_id": "task-0002"}]),
                            self.op("delete_task", id="task-0001"))
        self.assertEqual(state2["top3"], [{"task_id": "task-0002"}])
        self.assertEqual(state2["daily_top3"], [{"task_id": "task-0002"}])

    def test_daily_top3_independence_shared_task_sync_and_backward_compat(self):
        state = self.apply(
            None,
            self.op("upsert_task", task=task("task-0001", "branch-work", title="Weekly anchor")),
            self.op("upsert_task", task=task("task-0002", "branch-gym", title="Daily move")),
            self.op("set_top3", top3=[{"task_id": "task-0001"}]),
            self.op("set_daily_top3", top3=[{"task_id": "task-0001"}, {"task_id": "task-0002"}]),
        )
        self.assertEqual(state["top3"], [{"task_id": "task-0001"}])
        self.assertEqual(state["daily_top3"], [{"task_id": "task-0001"}, {"task_id": "task-0002"}])

        # toggle_top3 works for daily-only pinned tasks and updates the single task row.
        state = self.apply(state, self.op("toggle_top3", id="task-0002", done=True, date="2026-12-14"))
        self.assertTrue(next(t for t in state["tasks"] if t["id"] == "task-0002")["done"])

        # Deleting a branch cascades out of daily_top3 as well as top3.
        state = self.apply(state, self.op("delete_branch", id="branch-gym"))
        self.assertEqual(state["daily_top3"], [{"task_id": "task-0001"}])

        # Older snapshots missing daily_top3 normalize cleanly to [].
        legacy = {k: v for k, v in state.items() if k != "daily_top3"}
        self.assertEqual(life.normalize_state(legacy, STAMP)["daily_top3"], [])

        # clear_slate(all) resets daily_top3.
        cleared = self.apply(state, self.op("clear_slate", scope="all", active_year=2027))
        self.assertEqual(cleared["daily_top3"], [])
        self.assertEqual(cleared["top3"], [])

    def test_normalize_state_decodes_legacy_top3_and_drops_orphans(self):
        state = self.apply(None, self.op("upsert_task", task=task("task-0001")))
        legacy = {
            **state,
            "top3": [
                {"id": "top-0001", "title": "Old title", "branch_id": "branch-gym", "task_id": "task-0001", "done": True},
                {"id": "top-0002", "title": "Unlinked", "branch_id": None, "task_id": None, "done": False},
                {"id": "top-0003", "title": "Missing", "branch_id": "branch-gym", "task_id": "task-9999", "done": False},
            ],
        }
        normalized = life.normalize_state(legacy, STAMP)
        self.assertEqual(normalized["top3"], [{"task_id": "task-0001"}])

    def test_one_watering_per_root_per_day(self):
        def log(n):
            return {"id": f"log-000{n}", "root_id": "root-sleep", "date": "2026-12-14", "note": "", "created_at": STAMP}
        state = self.apply(None, self.op("log_root", log=log(1)), self.op("log_root", log=log(2)))
        self.assertEqual([item["id"] for item in state["root_logs"]], ["log-0002"])
        state = self.apply(state, self.op("unlog_root", root_id="root-sleep", date="2026-12-14"))
        self.assertEqual(state["root_logs"], [])

    def test_sample_year_clears_without_touching_real_records(self):
        real = self.op("upsert_task", task=task(done=True, completed_date="2026-03-01"))
        state = self.apply(None, real)
        sample = self.op("load_sample", year=2026, created_at=STAMP, root_days={"root-sleep": "10" * 182 + "1"},
                         tasks=[["branch-gym", "Demo squat", "2026-05-02", True], ["branch-gone", "Nope", None, False]],
                         people=[], top3=[], reviews=[])
        loaded = self.apply(state, sample)
        self.assertEqual(len(loaded["tasks"]), 2)
        self.assertEqual(len(loaded["root_logs"]), 183)
        self.assertEqual(branch(loaded)["last_touched"], "2026-05-02")
        cleared = self.apply(loaded, self.op("clear_slate", scope="sample", active_year=2027))
        self.assertEqual([t["id"] for t in cleared["tasks"]], ["task-0001"])
        self.assertEqual(cleared["root_logs"], [])
        self.assertEqual(branch(cleared)["last_touched"], "2026-03-01")
        self.assertEqual(cleared["settings"]["active_year"], 2027)

    def test_root_rule_defaults_validates_and_persists(self):
        legacy_root = {k: v for k, v in life.DEFAULT_ROOTS[0].items() if k != "rule"}
        state = self.apply(None, self.op("upsert_root", root=legacy_root))
        self.assertEqual(state["roots"][0]["rule"], "")

        updated = self.apply(state, self.op("upsert_root", root={**legacy_root, "rule": "  7h+ sleep  "}))
        self.assertEqual(updated["roots"][0]["rule"], "7h+ sleep")

        with self.assertRaises(ValueError):
            life.validate_op(self.op("upsert_root", root={**legacy_root, "rule": "x" * 121}))

    def test_branch_notes_allow_multiline_up_to_2000_chars(self):
        long_multiline = "Line one\r\nLine two\n" + ("a" * 1980)
        updated = self.apply(None, self.op("upsert_branch", branch={
            **life.DEFAULT_BRANCHES[0], "notes": f"  {long_multiline}  "
        }))
        saved = updated["branches"][0]["notes"]
        self.assertIn("\n", saved)
        self.assertNotIn("\r", saved)
        self.assertEqual(len(saved), 1998)
        self.assertEqual(life.normalize_state(updated)["branches"][0]["notes"], saved)

        for bad_notes in ("a" * 2001, "ok\x00bad"):
            with self.subTest(bad_notes=bad_notes[:20]), self.assertRaises(ValueError):
                life.validate_op(self.op("upsert_branch", branch={**life.DEFAULT_BRANCHES[0], "notes": bad_notes}))

    def test_shared_fixture_matches_the_typescript_implementation(self):
        fixture = json.loads(FIXTURE.read_text())
        state, _ = life.apply_ops(None, fixture["ops"], fixture["timestamp"])
        self.assertEqual(state, fixture["expected"])
        self.assertEqual(life.normalize_state(state), state)


class LifeWorkerTests(unittest.TestCase):
    def run_worker(self, blob, folder, ops):
        publication = LocalPublication(Path(folder))
        with patch("portal.worker.focus_services", return_value=(LifeBlobs(blob), publication)):
            return worker.main(["life", encode_payload({"ops": ops})]), publication.read_life()

    def test_worker_bootstraps_checkpoint_then_publishes_the_same_state(self):
        blob = FakeBlob()
        with tempfile.TemporaryDirectory() as folder:
            code, published = self.run_worker(blob, folder, [Ops()("upsert_task", task=task())])
        self.assertEqual(code, 0)
        self.assertEqual(blob.events, ["upload_init", "lease:60", "upload_leased"])
        self.assertFalse(blob.leased)
        self.assertEqual(json.loads(blob.data), published)
        self.assertEqual(published["receipts"], ["req-0001"])

    def test_worker_publishes_rejections_so_clients_can_drop_them(self):
        with tempfile.TemporaryDirectory() as folder:
            code, published = self.run_worker(FakeBlob(), folder, [Ops()("complete_task", id="task-gone", done=True,
                                                                        date="2026-12-14")])
        self.assertEqual(code, 1)
        self.assertEqual(published["failures"][0]["request_id"], "req-0001")

    def test_worker_never_publishes_without_the_lease(self):
        with tempfile.TemporaryDirectory() as folder, \
                patch("portal.worker.LifeCheckpoint.__enter__", side_effect=ResourceExistsError("busy")):
            code, published = self.run_worker(FakeBlob(b"{}"), folder, [Ops()("delete_task", id="task-0001")])
        self.assertEqual(code, 1)
        self.assertIsNone(published)

    def test_worker_rejects_malformed_payload(self):
        with self.assertLogs(level="ERROR"):
            self.assertEqual(worker.main(["life", "bm90LWpzb24"]), 1)


if __name__ == "__main__":
    unittest.main()
