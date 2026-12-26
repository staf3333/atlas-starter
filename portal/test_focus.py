import base64
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from azure.core.exceptions import ResourceExistsError, ResourceNotFoundError

from portal import focus, worker
from portal.storage import LocalPublication


def sample_session(**overrides):
    base = {
        "id": "sess-0001",
        "date": "2026-12-11",
        "started_at": "2026-12-11T14:00:00Z",
        "ended_at": "2026-12-11T14:25:00Z",
        "duration_minutes": 25,
        "category": "Coding",
        "preset": "25/5",
        "note": "Graph traversal drills",
        "source": "timer",
    }
    return {**base, **overrides}


def encode_payload(obj: dict) -> str:
    return base64.urlsafe_b64encode(json.dumps(obj).encode("utf-8")).decode("ascii").rstrip("=")


class FakeLease:
    def __init__(self, owner):
        self.owner = owner
        self.released = False

    def release(self):
        self.released = True
        self.owner.leased = False


class FakeBlob:
    def __init__(self, initial: bytes | None = None, busy: bool = False):
        self.data = initial
        self.busy = busy
        self.leased = False
        self.events: list[str] = []

    def acquire_lease(self, lease_duration=60):
        if self.data is None:
            raise ResourceNotFoundError("not found")
        if self.busy or self.leased:
            raise ResourceExistsError("busy")
        self.leased = True
        self.events.append(f"lease:{lease_duration}")
        return FakeLease(self)

    def upload_blob(self, payload, overwrite=True, lease=None, content_settings=None):
        if not overwrite and self.data is not None:
            raise ResourceExistsError("already exists")
        self.data = payload.encode("utf-8") if isinstance(payload, str) else payload
        self.events.append("upload_leased" if lease else "upload_init")

    def download_blob(self, lease=None):
        if self.data is None:
            raise ResourceNotFoundError("not found")
        data = self.data
        class _Reader:
            def readall(self_inner):
                return data
        return _Reader()


class FakeBlobs:
    def __init__(self, blob: FakeBlob):
        self.blob = blob

    def get_blob_client(self, container: str, name: str):
        assert container == "finance-state" and name == "focus.json"
        return self.blob


class FocusValidationTests(unittest.TestCase):
    def test_apply_ops_upsert_edit_delete_and_idempotency(self):
        op1 = {"request_id": "req-0001", "action": "upsert_session", "session": sample_session()}
        state, ok = focus.apply_ops(None, [op1], timestamp="2026-12-11T15:00:00+00:00")
        self.assertTrue(ok)
        self.assertEqual(len(state["sessions"]), 1)
        self.assertEqual(state["receipts"], ["req-0001"])

        # Replaying the same request_id must be idempotent even with modified content
        replay = {"request_id": "req-0001", "action": "upsert_session", "session": sample_session(note="Changed")}
        replayed, ok = focus.apply_ops(state, [replay], timestamp="2026-12-11T15:01:00+00:00")
        self.assertTrue(ok)
        self.assertEqual(replayed["sessions"][0]["note"], "Graph traversal drills")

        # Edit existing session with new request_id
        op2 = {"request_id": "req-0002", "action": "upsert_session", "session": sample_session(duration_minutes=50, preset="50/10")}
        edited, ok = focus.apply_ops(replayed, [op2])
        self.assertTrue(ok)
        self.assertEqual(edited["sessions"][0]["duration_minutes"], 50)

        # Delete session
        op3 = {"request_id": "req-0003", "action": "delete_session", "id": "sess-0001"}
        deleted, ok = focus.apply_ops(edited, [op3])
        self.assertTrue(ok)
        self.assertEqual(deleted["sessions"], [])

    def test_update_settings_and_bounds_rejection(self):
        settings = {
            **focus.DEFAULT_SETTINGS,
            "daily_goal_minutes": 240,
            "sprint_target_hours": 100,
            "ev_rate_per_hour": 750,
            "auto_start_next": True,
            "categories": ["Coding", "System Design", "Mocks"],
        }
        state, ok = focus.apply_ops(None, [{"request_id": "req-set-1", "action": "update_settings", "settings": settings}])
        self.assertTrue(ok)
        self.assertEqual(state["settings"]["daily_goal_minutes"], 240)
        self.assertEqual(state["settings"]["ev_rate_per_hour"], 750)
        self.assertTrue(state["settings"]["auto_start_next"])
        self.assertFalse(focus.DEFAULT_SETTINGS["auto_start_next"])

        # Invalid duration, reversed timestamps, naive timestamp, invalid calendar date, duplicate categories
        with self.assertRaises(ValueError):
            focus.validate_session(sample_session(duration_minutes=0))
        with self.assertRaises(ValueError):
            focus.validate_session(sample_session(duration_minutes=481))
        with self.assertRaises(ValueError):
            focus.validate_session(sample_session(ended_at="2026-12-11T13:00:00Z"))
        with self.assertRaises(ValueError):
            focus.validate_session(sample_session(started_at="2026-12-11T14:00:00"))
        with self.assertRaises(ValueError):
            focus.validate_session(sample_session(date="2026-02-30"))
        with self.assertRaises(ValueError):
            focus.validate_settings({**focus.DEFAULT_SETTINGS, "categories": ["Coding", "coding"]})
        with self.assertRaises(ValueError):
            focus.validate_settings({**focus.DEFAULT_SETTINGS, "sprint_start_date": "2027-02-01", "sprint_end_date": "2027-01-12"})
        with self.assertRaises(ValueError):
            focus.decode_batch("x" * (focus.MAX_PAYLOAD_CHARS + 1))

    def test_legacy_state_backfills_work_track_defaults_without_losing_sessions(self):
        legacy_settings = {
            k: v for k, v in focus.DEFAULT_SETTINGS.items()
            if k not in ("work_daily_goal_minutes", "work_categories")
        }
        legacy_settings["categories"] = ["Coding", "System Design", "Mocks"]
        legacy_state = {
            "version": 1,
            "updated_at": "2026-12-11T12:00:00+00:00",
            "settings": legacy_settings,
            "sessions": [
                sample_session(id="sess-prep-1", category="Coding", duration_minutes=50),
                sample_session(id="sess-work-1", category="Work", duration_minutes=60),
            ],
            "receipts": ["req-old-1"],
            "failures": [],
        }

        normalized = focus.normalize_state(legacy_state)
        self.assertEqual(normalized["settings"]["daily_goal_minutes"], 180)
        self.assertEqual(normalized["settings"]["work_daily_goal_minutes"], 240)
        self.assertEqual(normalized["settings"]["work_categories"], ["Work"])
        self.assertEqual(len(normalized["sessions"]), 2)

        # Applying a new op on legacy state preserves sessions and persists backfilled defaults
        next_state, ok = focus.apply_ops(
            legacy_state,
            [{"request_id": "req-new-1", "action": "upsert_session", "session": sample_session(id="sess-work-2", category="Work")}],
        )
        self.assertTrue(ok)
        self.assertEqual(len(next_state["sessions"]), 3)
        self.assertEqual(next_state["settings"]["work_daily_goal_minutes"], 240)
        self.assertEqual(next_state["settings"]["work_categories"], ["Work"])

    def test_work_track_settings_validation_and_persistence(self):
        custom_settings = {
            **focus.DEFAULT_SETTINGS,
            "daily_goal_minutes": 150,
            "work_daily_goal_minutes": 300,
            "categories": ["Coding", "System Design", "Work", "Client Ops"],
            "work_categories": ["Work", "Client Ops"],
        }
        state, ok = focus.apply_ops(
            None,
            [{"request_id": "req-work-set-1", "action": "update_settings", "settings": custom_settings}],
        )
        self.assertTrue(ok)
        self.assertEqual(state["settings"]["daily_goal_minutes"], 150)
        self.assertEqual(state["settings"]["work_daily_goal_minutes"], 300)
        self.assertEqual(state["settings"]["work_categories"], ["Work", "Client Ops"])

        # Empty work_categories list is allowed (all categories count as Prep)
        all_prep = focus.validate_settings({**focus.DEFAULT_SETTINGS, "work_categories": []})
        self.assertEqual(all_prep["work_categories"], [])

        # Strict validation rejects invalid work_daily_goal_minutes and work_categories
        for bad_goal in (0, 14, 961, True, 240.5, "240", None):
            with self.assertRaises(ValueError):
                focus.validate_settings({**focus.DEFAULT_SETTINGS, "work_daily_goal_minutes": bad_goal})
        for bad_cats in (
            None,
            "Work",
            [""],
            ["Work", "work"],
            ["Work\nBad"],
            [f"Cat{i}" for i in range(21)],
        ):
            with self.assertRaises(ValueError):
                focus.validate_settings({**focus.DEFAULT_SETTINGS, "work_categories": bad_cats})

        # Persistence through worker checkpoint round-trip
        with tempfile.TemporaryDirectory() as tmp:
            pub = LocalPublication(Path(tmp))
            blob = FakeBlob(initial=None)
            payload = encode_payload({"ops": [
                {"request_id": "req-work-pers-1", "action": "update_settings", "settings": custom_settings}
            ]})
            with patch.object(worker, "focus_services", return_value=(FakeBlobs(blob), pub)):
                code = worker.main(["focus", payload])
            self.assertEqual(code, 0)
            published = pub.read_focus()
            self.assertIsNotNone(published)
            self.assertEqual(published["settings"]["work_daily_goal_minutes"], 300)
            self.assertEqual(published["settings"]["work_categories"], ["Work", "Client Ops"])

    def test_chime_sound_defaults_persistence_and_validation(self):
        self.assertEqual(focus.DEFAULT_SETTINGS["chime_sound"], "classic")

        # Legacy settings without chime_sound backfill cleanly to "classic"
        legacy_settings = {k: v for k, v in focus.DEFAULT_SETTINGS.items() if k != "chime_sound"}
        validated_legacy = focus.validate_settings(legacy_settings)
        self.assertEqual(validated_legacy["chime_sound"], "classic")

        legacy_state = {
            "version": 1,
            "updated_at": "2026-12-11T12:00:00+00:00",
            "settings": legacy_settings,
            "sessions": [sample_session(id="sess-legacy-chime")],
            "receipts": [],
            "failures": [],
        }
        normalized = focus.normalize_state(legacy_state)
        self.assertEqual(normalized["settings"]["chime_sound"], "classic")
        self.assertEqual(len(normalized["sessions"]), 1)

        # Every supported chime validates and persists cleanly
        for idx, chime in enumerate(focus.CHIME_SOUNDS):
            state, ok = focus.apply_ops(
                None,
                [{
                    "request_id": f"req-chime-{idx}",
                    "action": "update_settings",
                    "settings": {**focus.DEFAULT_SETTINGS, "chime_sound": chime},
                }],
            )
            self.assertTrue(ok)
            self.assertEqual(state["settings"]["chime_sound"], chime)

        # Invalid chime_sound values are rejected strictly
        for bad_chime in (None, "", "siren", "BELL", 123, True, ["bell"]):
            with self.assertRaisesRegex(ValueError, "chime_sound"):
                focus.validate_settings({**focus.DEFAULT_SETTINGS, "chime_sound": bad_chime})

        # Worker checkpoint persistence round-trip
        with tempfile.TemporaryDirectory() as tmp:
            pub = LocalPublication(Path(tmp))
            blob = FakeBlob(initial=None)
            payload = encode_payload({"ops": [{
                "request_id": "req-chime-pers-1",
                "action": "update_settings",
                "settings": {**focus.DEFAULT_SETTINGS, "chime_sound": "gong"},
            }]})
            with patch.object(worker, "focus_services", return_value=(FakeBlobs(blob), pub)):
                code = worker.main(["focus", payload])
            self.assertEqual(code, 0)
            published = pub.read_focus()
            self.assertIsNotNone(published)
            self.assertEqual(published["settings"]["chime_sound"], "gong")

    def test_worker_focus_bootstraps_blob_and_publishes_after_checkpoint(self):
        with tempfile.TemporaryDirectory() as tmp:
            pub = LocalPublication(Path(tmp))
            blob = FakeBlob(initial=None)
            payload = encode_payload({"ops": [
                {"request_id": "req-boot-1", "action": "upsert_session", "session": sample_session()}
            ]})
            with patch.object(worker, "focus_services", return_value=(FakeBlobs(blob), pub)):
                code = worker.main(["focus", payload])
            self.assertEqual(code, 0)
            self.assertIn("upload_init", blob.events)
            self.assertIn("upload_leased", blob.events)
            self.assertFalse(blob.leased)
            published = pub.read_focus()
            self.assertIsNotNone(published)
            self.assertEqual(len(published["sessions"]), 1)
            self.assertEqual(published["receipts"], ["req-boot-1"])

    def test_worker_focus_skips_unleased_write_when_checkpoint_busy(self):
        with tempfile.TemporaryDirectory() as tmp:
            pub = LocalPublication(Path(tmp))
            baseline = focus.empty("2026-12-11T12:00:00+00:00")
            pub.write_focus(baseline)
            blob = FakeBlob(initial=json.dumps(baseline).encode("utf-8"), busy=True)
            ops = [{"request_id": "req-busy-1", "action": "upsert_session", "session": sample_session()}]
            with patch.object(worker, "focus_services", return_value=(FakeBlobs(blob), pub)), \
                 patch.object(worker.FocusCheckpoint, "__init__", lambda self, b, wait_seconds=0, sleep=None: (
                     setattr(self, "blob", b), setattr(self, "wait", 0), setattr(self, "sleep", lambda _: None), setattr(self, "lease", None)
                 ) and None):
                code = worker.run_focus(ops)
            self.assertEqual(code, 1)
            # Published focus.json must remain untouched (no unleased overwrite or terminal failure).
            self.assertEqual(pub.read_focus(), baseline)


if __name__ == "__main__":
    unittest.main()
