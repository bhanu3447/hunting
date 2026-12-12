from datetime import UTC, datetime, timedelta
from pathlib import Path

from automation import phase3_extra as px
from automation.companies import is_stale
from automation.db import MemoryStore
from automation.mock import DEMO_USER, demo_store

from .test_notify_pipeline import kinds
from .test_pipeline import NOW, go

U = "u1"
SCORED = [{"id": "a", "score": 90, "ineligible": False}, {"id": "b", "score": 95, "ineligible": True},
          {"id": "c", "score": 70, "ineligible": False}, {"id": "d", "score": 88, "ineligible": False},
          {"id": "e", "score": 99, "ineligible": False}]
NEW = {"a", "b", "c", "d"}  # e is old


def store_with(**settings):
    s = MemoryStore()
    s.settings[U] = {"ai_enabled": True, "ai_daily_request_limit": 50, "auto_generate_for_excellent": True, **settings}
    s.master_resumes[U] = "r1"
    return s


def test_awaiting_notes_dedup_in_pipeline():
    store = demo_store()
    store.applications.append({"id": "ap1", "user_id": DEMO_USER, "company_name": "C", "job_title": "Dev",
                               "status": "awaiting_approval", "approval_status": "awaiting"})
    store.applications.append({"id": "ap2", "user_id": DEMO_USER, "company_name": "C", "job_title": "Dev",
                               "status": "saved", "approval_status": "none"})
    go(store)
    go(store, now=NOW + timedelta(hours=5))
    keys = [n["dedup_key"] for n in store.notifications if n["kind"] == "awaiting_approval"]
    assert keys == ["awaiting_approval:ap1"] and "awaiting_approval" in kinds(store)


def test_auto_generate_only_new_excellent_eligible():
    s = store_with()
    assert px.auto_generate(s, U, SCORED, NEW, NOW) == 2
    assert sorted(r["job_id"] for r in s.gen_requests) == ["a", "d"]
    assert all(r["base_resume_id"] == "r1" and r["status"] == "pending" and r["use_ai"] for r in s.gen_requests)


def test_auto_generate_flag_off_no_resume_and_no_duplicates():
    assert px.auto_generate(store_with(auto_generate_for_excellent=False), U, SCORED, NEW, NOW) == 0
    s = store_with()
    s.master_resumes.clear()
    assert px.auto_generate(s, U, SCORED, NEW, NOW) == 0
    s = store_with()
    assert px.auto_generate(s, U, SCORED, NEW, NOW) == 2
    assert px.auto_generate(s, U, SCORED, NEW, NOW) == 0 and len(s.gen_requests) == 2


def test_auto_generate_respects_daily_limit():
    s = store_with(ai_daily_request_limit=3)
    s.usage[(U, NOW.date().isoformat())] = 2
    assert px.auto_generate(s, U, SCORED, NEW, NOW) == 1
    s = store_with(ai_daily_request_limit=3)
    s.gen_requests.append({"user_id": U, "job_id": "z", "requested_at": NOW, "status": "pending"})
    s.usage[(U, NOW.date().isoformat())] = 2
    assert px.auto_generate(s, U, SCORED, NEW, NOW) == 0


def test_auto_generate_per_run_cap_and_ai_disabled():
    many = [{"id": str(i), "score": 90, "ineligible": False} for i in range(9)]
    s = store_with()
    assert px.auto_generate(s, U, many, {j["id"] for j in many}, NOW) == px.AUTO_GEN_PER_RUN
    s = store_with(ai_enabled=False, ai_daily_request_limit=0)
    assert px.auto_generate(s, U, SCORED, NEW, NOW) == 2 and not s.gen_requests[0]["use_ai"]


def test_auto_generate_in_pipeline():
    store = demo_store()
    store.settings[DEMO_USER] = {"auto_generate_for_excellent": True, "ai_daily_request_limit": 50}
    store.master_resumes[DEMO_USER] = "rm"
    summary, _ = go(store)
    n = summary["results"][0]["phase3"]["auto_generated"]
    assert n == len(store.gen_requests) and all(r["job_id"] for r in store.gen_requests)
    go(store, now=NOW + timedelta(hours=1))
    assert len(store.gen_requests) == n


def test_quota_exhausted_once_per_ist_day():
    s = store_with(ai_daily_request_limit=5)
    assert px.quota_notes(s, U, NOW) == []
    s.usage[(U, NOW.date().isoformat())] = 5
    rows = px.quota_notes(s, U, NOW)
    assert [r["kind"] for r in rows] == ["quota_exhausted"] and rows[0]["dedup_key"] == "quota_exhausted:2026-12-11"
    assert px.quota_notes(s, U, NOW + timedelta(hours=1))[0]["dedup_key"] == rows[0]["dedup_key"]
    assert px.quota_notes(store_with(ai_enabled=False, ai_daily_request_limit=1), U, NOW) == []


def test_quota_exhausted_from_paused_request_in_pipeline():
    store = demo_store()
    store.settings[DEMO_USER] = {"ai_daily_request_limit": 50}
    store.gen_requests.append({"user_id": DEMO_USER, "job_id": "j", "status": "quota_paused", "requested_at": NOW})
    go(store)
    go(store, now=NOW + timedelta(hours=2))
    assert [n["dedup_key"] for n in store.notifications if n["kind"] == "quota_exhausted"] == [
        "quota_exhausted:2026-12-11"]


def test_quota_exhausted_from_paused_draft_worker_marks_done():
    """The worker marks a paused request `done` and flags the draft; that alone must fire the note,
    also with a daily limit of 0 (every AI call paused) and below the limit (provider 429)."""
    for limit, used in ((0, 0), (50, 3)):
        s = store_with(ai_daily_request_limit=limit)
        s.usage[(U, NOW.date().isoformat())] = used
        s.gen_requests.append({"user_id": U, "job_id": "j", "status": "done", "requested_at": NOW})
        assert px.quota_notes(s, U, NOW) == []
        s.versions.append({"user_id": U, "created_at": NOW - timedelta(days=1), "jd_analysis": {"quota_paused": True}})
        s.versions.append({"user_id": U, "created_at": NOW, "jd_analysis": {"quota_paused": False}})
        assert px.quota_notes(s, U, NOW) == []  # yesterday's paused draft / unpaused draft today: no note
        s.versions.append({"user_id": U, "created_at": NOW, "jd_analysis": {"quota_paused": True}})
        rows = px.quota_notes(s, U, NOW)
        assert [r["dedup_key"] for r in rows] == ["quota_exhausted:2026-12-11"]
        assert f"{used}/{limit}" in rows[0]["body"]
    assert px.quota_notes(store_with(ai_daily_request_limit=0), U, NOW) == []  # limit 0, nothing paused


def test_postgrest_count_paused_drafts_filter():
    from automation.store3 import PostgrestPhase3

    class Fake(PostgrestPhase3):
        def count_rows(self, table, user_id, filters):
            self.seen = (table, user_id, filters)
            return 1

    f = Fake()
    assert f.count_paused_drafts(U, NOW) == 1
    assert f.seen == ("resume_versions", U, {"created_at": f"gte.{NOW.isoformat()}",
                                            "jd_analysis->>quota_paused": "eq.true"})


def test_company_stale_after_14_days():
    now = datetime(2026, 12, 20, tzinfo=UTC)
    assert not is_stale({"last_verified_at": (now - timedelta(days=13)).isoformat()}, now)
    assert is_stale({"last_verified_at": (now - timedelta(days=15)).isoformat()}, now)
    assert is_stale({"last_verified_at": None}, now)


def test_migration_0004_guard():
    sql = Path("supabase/migrations/0004_approval_guard.sql").read_text(encoding="utf-8")
    assert sql.count("drop constraint if exists") == 2 and sql.count("not valid") >= 2
    assert "approval_status = 'approved'" in sql and "submitted_confirmed_at is not null" in sql
    assert "applied_at" not in sql.split("check", 2)[2]
