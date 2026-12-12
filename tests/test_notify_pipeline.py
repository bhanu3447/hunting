import json
from datetime import UTC, date, datetime, timedelta

import httpx

from automation import notify
from automation.db import MemoryStore, PostgrestStore
from automation.mock import DEMO_USER, demo_store
from automation.phase3 import expiry_skipped, ok_sources
from job_sources.http import HttpClient

from .test_pipeline import NOW, go, http_with


def kinds(store):
    return sorted(n["kind"] for n in store.notifications)


def test_first_run_companies_notifications_audit():
    store = demo_store()
    summary, _ = go(store)
    res = summary["results"][0]
    assert res["phase3"]["errors"] == [] and res["phase3"]["companies"]["seen"] == 8
    statuses = {c["name"]: c["status"] for c in store.companies.values()}
    assert statuses["GitLab"] == "verified" and "potential_risk" not in statuses.values()
    gitlab = next(c for c in store.companies.values() if c["name"] == "GitLab")
    assert gitlab["careers_url"].startswith("https://") and gitlab["evidence"] and gitlab["recruiter_questions"]
    assert all(j.get("company_id") for j in store.jobs.values())
    assert [a["action"] for a in store.audit_logs] == ["automation.run_started", "automation.run_finished"]
    assert all(a["actor"] == "automation" and a["entity_id"] == res["run_id"] for a in store.audit_logs)
    k = kinds(store)
    assert k.count("new_matches") == 1 and k.count("daily_summary") == 1
    assert all(n["dedup_key"] and n["user_id"] == DEMO_USER for n in store.notifications)


def test_notifications_dedup_across_runs():
    store = demo_store()
    go(store)
    first = {n["dedup_key"] for n in store.notifications}
    go(store, now=NOW + timedelta(hours=5))
    keys = [n["dedup_key"] for n in store.notifications]
    assert len(keys) == len(set(keys))
    added = set(keys) - first
    assert all(not k.startswith(("excellent_match:", "daily_summary:")) for k in added)  # same job, same IST day
    assert not any(k.startswith("new_matches:") for k in added)  # second run found nothing new


def test_excellent_rules_and_failure_notes():
    scored = [{"id": "a", "title": "T", "company_name": "C", "score": 90, "ineligible": False},
              {"id": "b", "title": "T", "company_name": "C", "score": 95, "ineligible": True},
              {"id": "c", "title": "T", "company_name": "C", "score": 84, "ineligible": False}]
    rows = notify.run_notes("u", "r1", scored, {"a", "c"}, {"lever": {"errors": ["HTTP 500"], "fetched": 0},
                                                         "remotive": {"errors": [], "fetched": 3}})
    assert [r["dedup_key"] for r in rows] == ["new_matches:r1", "excellent_match:a", "automation_failure:r1:lever"]
    assert rows[0]["title"] == "2 new matching job(s)"


def test_failed_source_notification_in_pipeline():
    store = demo_store()
    go(store, http_with({"api.lever.co"}, []))
    assert any(n["dedup_key"].endswith(":lever") and n["kind"] == "automation_failure" for n in store.notifications)


def test_emit_skips_known_keys():
    store = MemoryStore()
    row = notify.note("u", "follow_up", "t", None, None, "k1")
    assert notify.emit(store, "u", [row, dict(row)]) == 1
    assert notify.emit(store, "u", [row, notify.note("u", "follow_up", "t", None, None, "k2")]) == 1
    assert notify.emit(store, "u", []) == 0 and len(store.notifications) == 2


def test_jobs_still_listed_never_expire():
    store = demo_store()
    go(store)
    go(store, now=NOW + timedelta(days=10))  # every job is still in its feed -> touched -> not expired
    assert not any(j.get("is_expired") for j in store.jobs.values())


def test_expiry_only_for_clean_sources_with_jobs():
    assert ok_sources({"a": {"errors": [], "fetched": 3}, "b": {"errors": ["x"], "fetched": 2},
                       "c": {"errors": [], "fetched": 0}, "d": {"errors": [], "fetched": 9, "truncated": True},
                       "e": {"errors": [], "fetched": 9, "truncated": False}}) == ["a", "e"]
    assert expiry_skipped({"a": {"truncated": False}, "d": {"truncated": True}, "x": {}}) == ["d"]


def _truncated_run(store, now, max_jobs):
    """One Workable board with 5 Java jobs; max_jobs < 5 truncates the fetch."""
    jobs = [{"title": f"Java Developer {i}", "shortcode": f"J{i}", "published_on": f"2026-12-0{i + 1}",
             "city": "Pune", "country": "India"} for i in range(5)]
    http = HttpClient(transport=httpx.MockTransport(lambda r: httpx.Response(200, json={"name": "Big", "jobs": jobs})),
                      sleep=lambda s: None)
    return go(store, http=http, now=now, max_jobs_per_source=max_jobs)


def test_truncated_fetch_skips_expiry_and_reports_it():
    """Jobs outside the cap were wrongly expired: a capped source can no longer prove a job disappeared."""
    store = demo_store()
    store.users[0].update(enabled_sources=["workable"], workable_boards=["big"])
    _truncated_run(store, NOW, 10)  # complete fetch: all 5 stored
    assert len(store.jobs) == 5
    summary, log = _truncated_run(store, NOW + timedelta(days=5), 2)  # only the 2 newest are returned now
    phase3 = summary["results"][0]["phase3"]
    assert phase3["expiry_skipped"] == ["workable"] and phase3["expired"] == 0
    assert not any(j.get("is_expired") for j in store.jobs.values())
    assert '"event": "expiry_skipped"' in log
    summary, _ = _truncated_run(store, NOW + timedelta(days=10), 10)  # complete fetch again: expiry back on
    assert summary["results"][0]["phase3"]["expiry_skipped"] == []
    assert not any(j.get("is_expired") for j in store.jobs.values())  # all 5 listed again -> touched


def test_expiry_in_pipeline_marks_missing_jobs():
    store = demo_store()
    go(store)
    stale = next(iter(store.jobs.values()))
    ghost_key = (DEMO_USER, "ghost")
    store.jobs[ghost_key] = {**stale, "id": "ghost-id", "dedup_key": "ghost", "title": "Old role",
                             "last_verified_at": NOW - timedelta(days=5)}
    store.saved.add((DEMO_USER, "ghost-id"))
    summary, _ = go(store, now=NOW + timedelta(hours=1))
    assert store.jobs[ghost_key]["is_expired"] is True
    assert summary["results"][0]["phase3"]["expired"] == 1
    assert any(n["dedup_key"] == "expiring_job:ghost-id" for n in store.notifications)
    assert not any(j.get("is_expired") for k, j in store.jobs.items() if k != ghost_key)


def test_follow_up_and_interview_reminders():
    store = demo_store()
    store.applications += [
        {"id": "a1", "user_id": DEMO_USER, "company_name": "C", "job_title": "Dev", "status": "applied",
         "follow_up_date": date(2026, 12, 11)},
        {"id": "a2", "user_id": DEMO_USER, "company_name": "C", "job_title": "Dev", "status": "rejected",
         "follow_up_date": date(2026, 12, 1)},
        {"id": "a3", "user_id": DEMO_USER, "company_name": "C", "job_title": "Dev", "status": "saved",
         "follow_up_date": date(2026, 12, 20)}]
    store.interviews += [
        {"id": "i1", "user_id": DEMO_USER, "round": "technical", "scheduled_at": NOW + timedelta(hours=3)},
        {"id": "i2", "user_id": DEMO_USER, "round": "hr", "scheduled_at": NOW + timedelta(days=3)}]
    go(store)
    keys = {n["dedup_key"] for n in store.notifications}
    assert "follow_up:a1:2026-12-11" in keys and not any(k.startswith(("follow_up:a2", "follow_up:a3")) for k in keys)
    assert f"interview:i1:{(NOW + timedelta(hours=3)).isoformat()}" in keys
    assert not any(k.startswith("interview:i2") for k in keys)


def test_verify_limit_and_stale_reverification(monkeypatch):
    store = demo_store()
    go(store, verify_limit=2)
    assert sum(1 for c in store.companies.values() if c.get("last_verified_at")) == 2
    go(store, now=NOW + timedelta(hours=1), verify_limit=100)
    assert all(c.get("last_verified_at") for c in store.companies.values())
    stamps = {c["id"]: c["last_verified_at"] for c in store.companies.values()}
    go(store, now=NOW + timedelta(days=2), verify_limit=100)  # not stale yet
    assert {c["id"]: c["last_verified_at"] for c in store.companies.values()} == stamps
    later = NOW + timedelta(days=15)
    go(store, now=later, verify_limit=100)
    assert all(c["last_verified_at"] == later.isoformat() for c in store.companies.values())


def test_env_verify_limit(monkeypatch):
    from automation.pipeline import Options

    monkeypatch.setenv("HUNT_VERIFY_PER_RUN", "7")
    assert Options().verify_limit == 7
    monkeypatch.setenv("HUNT_VERIFY_PER_RUN", "x")
    assert Options().verify_limit == 25


def test_phase3_errors_are_soft():
    store = demo_store()

    def broken(*a, **k):
        raise RuntimeError("relation companies does not exist")

    store.get_companies = broken
    store.add_audit = broken
    summary, log = go(store)
    res = summary["results"][0]
    assert res["status"] == "success" and len(store.jobs) == 13
    assert res["phase3"]["errors"][0].startswith("companies: RuntimeError")
    assert '"event": "audit_failed"' in log and '"event": "phase3_step_failed"' in log


def test_skipped_run_still_reminds_and_audits():
    store = demo_store()
    store.users[0]["daily_discover_limit"] = 0
    store.applications.append({"id": "a1", "user_id": DEMO_USER, "company_name": "C", "job_title": "D",
                               "status": "applied", "follow_up_date": date(2026, 12, 10)})
    summary, _ = go(store)
    assert summary["results"][0]["status"] == "skipped"
    assert kinds(store) == ["daily_summary", "follow_up"] and len(store.audit_logs) == 2


def test_postgrest_phase3_requests():
    seen = []

    def h(req):
        seen.append(req)
        if req.method == "GET" and req.url.path.endswith("/notifications"):
            return httpx.Response(200, json=[{"dedup_key": "k1"}])
        if req.method == "PATCH" and req.url.path.endswith("/jobs"):
            return httpx.Response(200, json=[{"id": "j1", "title": "T", "company_name": "C"}])
        if req.method == "GET" and req.url.path.endswith("/jobs"):
            return httpx.Response(200, json=[{"id": "j1", "title": "T", "company_name": "C",
                                              "job_matches": {"score": 90, "category": "excellent",
                                                              "ineligible": False}}])
        if req.method == "POST" and req.url.path.endswith("/companies"):
            return httpx.Response(201, json=[{"id": "c1", "norm_name": "acme", "last_verified_at": None}])
        return httpx.Response(200, json=[], headers={"Content-Range": "0-0/3"})

    store = PostgrestStore("https://p.supabase.co", "k", httpx.Client(transport=httpx.MockTransport(h)))
    assert store.notification_keys("u", ["k1", "k2"]) == {"k1"}
    assert store.insert_companies([{"user_id": "u", "name": "Acme", "norm_name": "acme"}])["acme"]["id"] == "c1"
    assert seen[-1].url.params["on_conflict"] == "user_id,norm_name"
    store.expire_jobs("u", ["lever", "ashby"], NOW)
    exp = seen[-1]
    assert exp.url.params["source"] == 'in.("ashby","lever")' and exp.url.params["is_expired"] == "eq.false"
    assert json.loads(exp.content) == {"is_expired": True}
    assert store.jobs_since("u", NOW)[0]["score"] == 90
    assert store.count_rows("companies", "u", {"status": "eq.verified"}) == 3
    store.due_follow_ups("u", date(2026, 12, 11))
    assert seen[-1].url.params["status"].startswith("not.in.(") and seen[-1].url.params["follow_up_date"] == \
        "lte.2026-12-11"
    store.upcoming_interviews("u", NOW, NOW + timedelta(hours=24))
    assert seen[-1].url.params["outcome"] == "eq.scheduled"
    store.add_audit({"user_id": "u", "action": "automation.run_started"})
    assert json.loads(seen[-1].content)["actor"] == "automation"
    store.upsert_daily_report("u", date(2026, 12, 11), {"new_jobs": 1})
    assert seen[-1].url.params["on_conflict"] == "user_id,day"
    assert "merge-duplicates" in seen[-1].headers["Prefer"]
    store.link_jobs("u", "c1", ["j1"])
    assert json.loads(seen[-1].content) == {"company_id": "c1"}
    store.update_company("c1", {"status": "verified"})
    assert seen[-1].url.params["id"] == "eq.c1"
    store.insert_notifications([{"user_id": "u", "dedup_key": "k2"}])
    assert seen[-1].method == "POST" and "on_conflict" not in seen[-1].url.params


def test_memory_store_defaults():
    s = MemoryStore()
    assert s.companies == {} and s.notifications == [] and s.get_daily_report("u", date(2026, 1, 1)) is None
    assert s.upcoming_interviews("u", datetime(2026, 1, 1, tzinfo=UTC), datetime(2026, 1, 2, tzinfo=UTC)) == []
